import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout } from "node:timers/promises";
import test, { type TestContext } from "node:test";
import type { Api, AssistantMessage, Model } from "@earendil-works/pi-ai";
import type { ExtensionAPI, ExtensionContext, SessionEntry } from "@earendil-works/pi-coding-agent";
import extension from "../src/index.ts";
import { MODELS_DEV_URL, PriceCatalog, findOriginalRates } from "../src/pricing.ts";
import { estimateMessage, formatSessionCost } from "../src/session-cost.ts";
import { CONFIG_ENTRY_TYPE, DEFAULT_CONFIG, type BalanceConfig } from "../src/types.ts";
import { loadConfig, persistConfig } from "../src/config.ts";
import { SUBSCRIPTION_ENTRY } from "../src/subscription.ts";
import { setLanguage } from "../src/i18n/index.ts";

process.env.PI_CODING_AGENT_DIR = join(tmpdir(), `pi-balance-agent-test-${process.pid}-${Date.now()}-${Math.random()}`);

const catalogData = {
  openai: { models: { "model-a": { cost: { input: 1, output: 2, cache_read: 0.1, cache_write: 1.25 } } } },
  anthropic: { models: { "model-b": { cost: { input: 3, output: 10, cache_read: 0.3, cache_write: 4 } } } },
  openrouter: { models: { "openai/model-a": { cost: { input: 99, output: 99 } } } },
};
const catalog = { find: (provider: string, model: string) => findOriginalRates(catalogData, provider, model) };
const piRates = { input: 10, output: 20, cacheRead: 0.5, cacheWrite: 2 };
const zeroCost = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 };
function assistant(provider: string, model: string, counts: Partial<AssistantMessage["usage"]> = {}): AssistantMessage {
  return {
    role: "assistant", provider, model, api: "openai-completions", content: [],
    stopReason: "stop", timestamp: Date.now(),
    usage: { input: 0, output: 0, cacheWrite: 0, cacheRead: 0, totalTokens: 0, cost: zeroCost, ...counts },
  };
}

test("original price takes precedence, buckets are disjoint, and provider multiplier is separate", () => {
  const relay = { cost: piRates } as Model<Api>;
  const message = assistant("relay", "openai/model-a", {
    input: 120_000, output: 30_000, cacheRead: 400_000, cacheWrite: 40_000, reasoning: 20_000,
  });
  const config = { ...DEFAULT_CONFIG, billing: { relay: { multiplier: 2, usdRates: { CNY: 5 } } } };
  const cost = estimateMessage(message, config, catalog, relay);
  assert.equal(cost, 0.54);
  assert.equal(formatSessionCost(cost, config, "relay", "¥"), "Session: ¥2.70");
  assert.equal(formatSessionCost(cost, config, "relay", "¥", 7), "Session: ¥3.78");
  assert.equal(formatSessionCost(cost, config, "relay", "¥", undefined), "Session: ¥2.70");
  assert.equal(formatSessionCost(cost, DEFAULT_CONFIG, "relay", "¥"), "Session: $0.54");
  assert.equal(formatSessionCost(cost, DEFAULT_CONFIG, "relay", "¥", undefined, () => 7.5), "Session: ¥4.05");
  assert.equal(formatSessionCost(undefined, DEFAULT_CONFIG, "relay", "¥"), "Session: unknown");
});

test("price override, Pi fallback and unknown prices are distinct, including free overrides", () => {
  const relay = { cost: piRates } as Model<Api>;
  const message = assistant("relay", "alias", { input: 10_000, output: 5_000 });
  assert.equal(estimateMessage(message, DEFAULT_CONFIG, catalog, relay), 0.2);
  assert.equal(estimateMessage(message, DEFAULT_CONFIG, catalog), undefined);
  assert.equal(estimateMessage(message, DEFAULT_CONFIG, catalog, { cost: zeroCost } as Model<Api>), undefined);
  assert.equal(estimateMessage(message, DEFAULT_CONFIG, catalog, {
    cost: { ...piRates, tiers: [{ ...piRates, input: 30, inputTokensAbove: 9_000 }] },
  } as Model<Api>), 0.4);
  const config = { ...DEFAULT_CONFIG, billing: { relay: { models: { alias: zeroCost } } } };
  assert.equal(estimateMessage(message, config, catalog, relay), 0);
  assert.equal(estimateMessage({ ...message, model: "missing", responseModel: "model-b" }, DEFAULT_CONFIG, catalog), 0.08);
  const write = assistant("anthropic", "model-b", { cacheWrite: 20_000, cacheWrite1h: 10_000 });
  assert.equal(estimateMessage(write, DEFAULT_CONFIG, catalog), 0.1);
});

async function testDir(t: TestContext) {
  const dir = await mkdtemp(join(process.env.TMPDIR ?? tmpdir(), "pi-balance-stats-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

test("display config persists in the agent directory and loads in a fresh session", async (t) => {
  const file = join(await testDir(t), "pi-balance", "config.json");
  let saved: unknown;
  const pi = { appendEntry: (_type: string, data: unknown) => { saved = data; } } as unknown as ExtensionAPI;
  const config: BalanceConfig = {
    ...DEFAULT_CONFIG, separator: "◆", showSessionCost: true, showSubscriptionUsage: true,
    billing: { relay: { multiplier: 1.75, usdRates: { CNY: 7.2 } } },
  };
  await persistConfig(pi, config, file);
  assert.deepEqual(saved, config);
  const freshSession = { sessionManager: { getEntries: () => [] } } as unknown as ExtensionContext;
  const loaded = await loadConfig(freshSession, file);
  assert.equal(loaded.separator, config.separator);
  assert.equal(loaded.showSessionCost, true);
  assert.equal(loaded.showSubscriptionUsage, true);
  assert.equal(loaded.billing.relay.multiplier, 1.75);
  assert.deepEqual(loaded.billing.relay.usdRates, { CNY: 7.2 });
});

test("Models.dev catalog caches across instances, refreshes daily, and retains stale data on outage", async (t) => {
  const file = join(await testDir(t), "models.json");
  let calls = 0;
  let now = 100;
  let fail = false;
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    calls++;
    assert.equal(url, MODELS_DEV_URL);
    assert.equal(new Headers(init.headers).has("authorization"), false);
    return fail ? new Response(null, { status: 503 }) : Response.json(catalogData);
  });
  const first = new PriceCatalog(file, () => now);
  const pending = first.refresh();
  assert.equal(first.refresh(), pending);
  assert.equal(await pending, true);
  assert.equal(first.find("relay", "openai/model-a")?.input, 1);
  const reloaded = new PriceCatalog(file, () => now);
  assert.equal(await reloaded.refresh(), true);
  assert.equal(calls, 1);
  now += 24 * 60 * 60 * 1000;
  fail = true;
  assert.equal(await reloaded.refresh(), false);
  assert.equal(reloaded.find("openai", "model-a")?.cacheWrite, 1.25);
  assert.equal(reloaded.refresh(), undefined);
  now += 15 * 60 * 1000;
  fail = false;
  assert.equal(await reloaded.refresh(), true);
  assert.equal(calls, 3);
});

type Handler = (event: Record<string, unknown>, ctx: ExtensionContext) => Promise<void>;
function harness(config: Partial<BalanceConfig>) {
  let status: string | undefined;
  let handlers = new Map<string, Handler>();
  let jwt = "";
  let kimiKey = "relay-key";
  let seq = 0;
  let session = "session-id";
  const entries: SessionEntry[] = [];
  const append = (entry: object) => entries.push({ id: String(++seq), ...entry } as SessionEntry);
  append({ type: "custom_message", customType: CONFIG_ENTRY_TYPE, content: config });
  const relay = { id: "openai/model-a", provider: "relay", baseUrl: "https://relay.example/v1", cost: piRates } as Model<Api>;
  const coder = { id: "model-a", provider: "openai-codex", baseUrl: "https://chatgpt.com/backend-api" } as Model<Api>;
  const ctx = {
    model: relay,
    sessionManager: { getEntries: () => [...entries], getSessionId: () => session },
    modelRegistry: {
      getApiKeyAndHeaders: async (m: Model<Api>) => ({ ok: true, apiKey: m.provider === "openai-codex" ? jwt : m.provider === "kimi" ? kimiKey : "relay-key" }),
      isUsingOAuth: (m: Model<Api>) => m.provider === "openai-codex",
      find: () => undefined,
      getProviderDisplayName: (provider: string) => provider === "relay" ? "bearlab" : provider,
    },
    ui: { setStatus: (_: string, value?: string) => { status = value; } },
  } as unknown as ExtensionContext;
  const appendEntry = (customType: string, data: unknown) => append({ type: "custom_message", customType, content: data });
  const start = () => {
    handlers = new Map();
    extension({
      on: (name: string, handler: Handler) => handlers.set(name, handler), registerCommand() {}, appendEntry,
    } as unknown as ExtensionAPI);
  };
  start();
  return {
    ctx, entries, relay, coder, status: () => status,
    add: (message: AssistantMessage) => append({ type: "message", message }),
    emit: (type: string, event = {}) => handlers.get(type)!({ type, ...event }, ctx),
    restart: start,
    fork: () => { session = "new-session"; },
    account: (id: string) => { jwt = "x." + Buffer.from(JSON.stringify({
      "https://api.openai.com/auth": { chatgpt_account_id: id },
    })).toString("base64url") + ".y"; },
    kimiAccount: (id: string) => { kimiKey = id; },
  };
}

async function waitFor(check: () => boolean) {
  for (let i = 0; i < 150 && !check(); i++) await setTimeout(10);
  assert.ok(check(), "expected updated status");
}

test("session status combines a relay and historical models, survives reload, and marks unknown costs", async (t) => {
  setLanguage("en");
  t.mock.method(globalThis, "fetch", async (raw: string) => {
    const url = new URL(raw);
    if (raw === MODELS_DEV_URL) return Response.json(catalogData);
    if (url.pathname === "/api/status") return Response.json({
      data: { quota_per_unit: 100, quota_display_type: "CNY", usd_exchange_rate: 7 },
    });
    if (url.pathname === "/api/usage/token/") return Response.json({
      data: { user_quota: { total_available: 200 }, remain_quota: 100 },
    });
    return new Response(null, { status: 404 });
  });
  const h = harness({
    separator: "|", showSessionCost: true,
    billing: { relay: { multiplier: 2, usdRates: { CNY: 9 } }, other: { multiplier: 0.5 } },
  });
  h.add(assistant("relay", "openai/model-a", { input: 100_000 }));
  h.add(assistant("other", "anthropic/model-b", { output: 10_000 }));
  await h.emit("session_start");
  const status = "bearlab: ¥14.00 | Token ¥7.00 | Session: ¥1.75";
  await waitFor(() => h.status() === status);
  await h.emit("session_shutdown");
  h.restart();
  await h.emit("session_start");
  await waitFor(() => h.status() === status);
  h.add(assistant("other", "not-in-catalog", { input: 10 }));
  await h.emit("turn_end");
  assert.match(h.status()!, / \| Session: unknown$/);
  await h.emit("session_shutdown");
});

test("Codex tracks each window and restores baselines, but never compares across resets or switches", async (t) => {
  let primary = 43;
  let secondary = 6;
  let reset = Math.floor(Date.now() / 1000) + 1_200;
  const weeklyReset = reset + 6 * 86_400;
  t.mock.method(globalThis, "fetch", async (raw: string) => {
    if (raw.includes("chatgpt.com")) return Response.json({ rate_limit: {
      primary_window: { used_percent: primary, reset_at: reset },
      secondary_window: { used_percent: secondary, reset_at: weeklyReset },
    } });
    return Response.json({ remaining: 10 });
  });
  const h = harness({ showSubscriptionUsage: true, codexAppServerFallback: false, separator: "/" });
  h.ctx.model = h.coder;
  h.account("first");
  await h.emit("session_start");
  await waitFor(() => /5h 57% .* \/ 7d 94%/.test(h.status() ?? ""));
  primary = 46;
  secondary = 7;
  await h.emit("model_select");
  await waitFor(() => /5h 54% \(-3%\) .* \/ 7d 93% \(-1%\)/.test(h.status() ?? ""));
  assert.ok(h.entries.some((entry) => entry.type === "custom_message" && entry.customType === SUBSCRIPTION_ENTRY));
  await h.emit("session_shutdown");
  h.restart();
  await h.emit("session_start");
  await waitFor(() => /5h 54% \(-3%\) .* \/ 7d 93% \(-1%\)/.test(h.status() ?? ""));
  reset += 18_000;
  primary = 48; // A new window can already have a higher usage at the next poll.
  secondary = 8;
  await h.emit("model_select");
  await waitFor(() => /5h 52% \(.*\).* \/ 7d 92% \(-2%\)/.test(h.status() ?? ""));
  h.account("second");
  secondary = 9;
  await h.emit("model_select");
  await waitFor(() => /7d 91% \(.*\)/.test(h.status() ?? ""));
  h.ctx.model = h.relay;
  await h.emit("model_select");
  await waitFor(() => h.status() === "bearlab: $10.00");
  h.ctx.model = h.coder;
  secondary = 10;
  await h.emit("model_select");
  await waitFor(() => /7d 90% \(.*\)/.test(h.status() ?? ""));
  h.fork();
  secondary = 11;
  await h.emit("session_start");
  await waitFor(() => /7d 89% \(.*\)/.test(h.status() ?? ""));
  await h.emit("session_shutdown");
});

test("Kimi subscription uses its own credential scope and the selected separator", async (t) => {
  let used = 43;
  let weekly = 6;
  const reset = new Date(Date.now() + 60 * 60 * 1000).toISOString();
  t.mock.method(globalThis, "fetch", async (raw: string) => {
    assert.equal(raw, "https://api.kimi.com/coding/v1/usages");
    return Response.json({
      limits: [{ window: { seconds: 18_000 }, detail: { limit: 100, used, resetTime: reset } }],
      usage: { limit: 100, used: weekly, resetTime: reset },
    });
  });
  const h = harness({ showSubscriptionUsage: true, separator: "◆" });
  h.ctx.model = { ...h.relay, provider: "kimi", baseUrl: "https://api.kimi.com/coding/v1" };
  await h.emit("session_start");
  await waitFor(() => /5h◆57% \(.*\) ◆ 7d◆94%/.test(h.status() ?? ""));
  used = 46;
  weekly = 7;
  await h.emit("model_select");
  await waitFor(() => /5h◆54% \(-3%\).* ◆ 7d◆93% \(-1%\)/.test(h.status() ?? ""));
  h.kimiAccount("new-key");
  await h.emit("model_select");
  await waitFor(() => /5h◆54% \(.*\) ◆ 7d◆93% \(.*\)/.test(h.status() ?? ""));
  await h.emit("session_shutdown");
});
