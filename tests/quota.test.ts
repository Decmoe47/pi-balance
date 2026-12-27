import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { setImmediate } from "node:timers/promises";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import extension from "../src/index.ts";
import { setLanguage } from "../src/i18n/index.ts";
import { configureNewApi, querySettings } from "../src/providers/newapi.ts";
import { CONFIG_ENTRY_TYPE } from "../src/types.ts";

process.env.PI_CODING_AGENT_DIR = join(tmpdir(), `pi-balance-quota-test-${process.pid}-${Date.now()}-${Math.random()}`);

setLanguage("zh-CN");
const base = "https://relay.example/v1";
const codex = { provider: "openai-codex", baseUrl: "https://chatgpt.com/backend-api", id: "gpt" };
const jwt = "a." + Buffer.from(JSON.stringify({
  "https://api.openai.com/auth": { chatgpt_account_id: "account" },
})).toString("base64url") + ".b";

async function setup(t: test.TestContext) {
  const dir = await mkdtemp(join(tmpdir(), "pi-balance-test-"));
  const old = process.env.PI_CODING_AGENT_DIR;
  process.env.PI_CODING_AGENT_DIR = dir;
  t.after(async () => {
    if (old === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = old;
    await rm(dir, { recursive: true });
  });
  const calls: { url: string; headers: Headers; redirect?: string }[] = [];
  const responses = new Map<string, unknown>();
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    calls.push({ url, headers: new Headers(init.headers), redirect: init.redirect });
    return Response.json(responses.get(new URL(url).pathname) ?? {});
  });
  let status: string | undefined;
  let savedMode: string | undefined;
  const handlers = new Map<string, Function>();
  extension({
    on: (name: string, handler: Function) => handlers.set(name, handler),
    registerCommand() {},
  } as unknown as ExtensionAPI);
  const ctx = {
    model: { provider: "arbitrary", baseUrl: base, id: "model" },
    sessionManager: { getEntries: () => savedMode === undefined ? [] : [
      { type: "custom", customType: CONFIG_ENTRY_TYPE, data: { newApiTokenDisplay: savedMode } },
    ] },
    ui: { setStatus: (_: string, text?: string) => { status = text; } },
    modelRegistry: {
      getAll: () => [codex],
      getProviderDisplayName: (provider: string) => provider === "arbitrary" ? "bearlab" : undefined,
      isUsingOAuth: (m: typeof codex) => m.provider.startsWith("openai"),
      getApiKeyAndHeaders: async (m: typeof codex) => ({
        ok: true, apiKey: m.provider === codex.provider ? jwt : "model-key",
        headers: { "x-private": "private" },
      }),
    },
  } as unknown as ExtensionContext;
  async function refresh() {
    await handlers.get("model_select")!({}, ctx);
    await setImmediate();
    return status;
  }
  return { ctx, responses, calls, refresh, dir, setMode: (mode: string) => { savedMode = mode; } };
}

test("NewAPI uses the active display name and shows only finite token quotas by default", async t => {
  const { responses, calls, refresh, setMode } = await setup(t);
  responses.set("/api/status", { data: { quota_per_unit: 100, quota_display_type: "CNY", usd_exchange_rate: 7 } });
  const user_quota = { total_available: 200 };
  responses.set("/api/usage/token/", { data: { user_quota, total_available: 0, unlimited_quota: false } });
  assert.equal(await refresh(), "bearlab: ¥14.00 · Token ¥0.00");
  assert.equal(calls.at(-2)?.headers.has("authorization"), false);
  assert.equal(calls.at(-1)?.headers.get("authorization"), "Bearer model-key");
  assert.ok(calls.every(c => c.redirect === "error"));
  responses.set("/api/usage/token/", { data: { user_quota, total_available: 0, unlimited_quota: true } });
  assert.equal(await refresh(), "bearlab: ¥14.00");
  setMode("invalid");
  assert.equal(await refresh(), "bearlab: ¥14.00");
  setMode("always");
  assert.equal(await refresh(), "bearlab: ¥14.00 · Token Unlimited");
  responses.set("/api/usage/token/", { data: { user_quota, remain_quota: 50 } });
  assert.equal(await refresh(), "bearlab: ¥14.00 · Token ¥3.50");
  setMode("hidden");
  assert.equal(await refresh(), "bearlab: ¥14.00");
  responses.set("/api/usage/token/", { data: { remain_quota: 50 } });
  calls.length = 0;
  assert.equal(await refresh(), undefined);
  assert.equal(await refresh(), undefined);
  assert.ok(calls.every(c => !c.url.endsWith("/usage")), "hidden NewAPI still matches without probing Sub2API");
});

test("Sub2API uses the same active provider display name", async t => {
  const { responses, refresh } = await setup(t);
  responses.set("/v1/usage", { remaining: 3.87 });
  assert.equal(await refresh(), "bearlab: $3.87");
});

test("query-only credentials never cross endpoints or survive a destination change", async t => {
  const { ctx, responses, calls, refresh } = await setup(t);
  async function configure(values: string[]) {
    let i = 0;
    ctx.ui.select = async (_, labels) => values.length ? labels[i++] : undefined;
    ctx.ui.input = async () => values.shift();
    await configureNewApi(ctx);
  }
  await configure(["https://other.example/v1", "query", "system", "42"]);
  responses.set("/api/user/self", { data: { quota: 50 } });
  responses.set("/api/usage/token/", { data: { total_available: 3 } });
  assert.equal(await refresh(), "bearlab: pt 50.00 · Token pt 3.00");
  assert.deepEqual(calls.map(c => c.headers.get("authorization")), [null, "Bearer query", "Bearer system"]);
  assert.deepEqual(calls.map(c => c.headers.get("new-api-user")), [null, null, "42"]);
  assert.ok(calls.every(c => c.url.startsWith("https://other.example/") && !c.headers.has("x-private")));
  await configure(["https://third.example"]);
  assert.deepEqual(querySettings("arbitrary", base), { baseUrl: "https://third.example" });
  assert.equal(await refresh(), undefined);
  assert.equal(calls.length, 3);
});

test("OAuth uses only the official companion and verifies the native registration", async t => {
  const { ctx, responses, calls, refresh, dir } = await setup(t);
  await writeFile(join(dir, "auth.json"), JSON.stringify({
    openai: { type: "oauth", access: "model-key", clientId: "app" },
    "openai-codex": { type: "oauth", access: jwt, accountId: "account" },
  }));
  const path = "/backend-api/wham/usage";
  responses.set(path, { rate_limit: { primary_window: { used_percent: 23, reset_after_seconds: 300 } } });
  Object.assign(ctx.model!, codex);
  assert.match(await refresh() ?? "", /^Codex: 5h 77% \(\d{2}:\d{2}\)$/);
  Object.assign(ctx.model!, { provider: "openai", baseUrl: "https://api.openai.com/v1" });
  responses.set(path + "/chatpass/apps", { items: [{ id: "wrong" }] });
  assert.match(await refresh() ?? "", /^OpenAI: .*登录/);
  assert.equal(calls.length, 2);
  responses.set(path + "/chatpass/apps", { items: [{ id: "app" }] });
  assert.match(await refresh() ?? "", /^OpenAI: 5h 77% \(\d{2}:\d{2}\)$/);
  assert.ok(calls.every(c => new URL(c.url).origin === "https://chatgpt.com" &&
    c.headers.get("authorization") === "Bearer " + jwt && !c.headers.has("x-private")));
  Object.assign(ctx.model!, { baseUrl: "https://api.openai.com.fake.example" });
  assert.equal(await refresh(), undefined);
  assert.equal(calls.length, 4);
});

test("billing fallback only reports account-level amounts and rejects unlimited placeholders", async t => {
  const { responses, refresh, calls } = await setup(t);
  const site = { quota_per_unit: 100, quota_display_type: "USD", display_token_stat_enabled: false };
  responses.set("/api/status", { data: site });
  responses.set("/api/usage/token/", { data: { total_available: 200 } });
  const subscription = "/v1/dashboard/billing/subscription";
  responses.set(subscription, { hard_limit_usd: 10 });
  responses.set("/v1/dashboard/billing/usage", { total_usage: 150 });
  assert.equal(await refresh(), "bearlab: $8.50 · Token $2.00");
  calls.length = 0;
  responses.set(subscription, { hard_limit_usd: 100_000_000 });
  assert.equal(await refresh(), "bearlab: Token $2.00");
  assert.ok(calls.every(c => !c.url.endsWith("/v1/usage")));
  site.display_token_stat_enabled = true;
  calls.length = 0;
  assert.equal(await refresh(), "bearlab: Token $2.00");
  assert.equal(calls.length, 2);
});
