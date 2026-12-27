import assert from "node:assert/strict";
import { setImmediate } from "node:timers/promises";
import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import type { ExtensionAPI, ExtensionContext, Theme } from "@earendil-works/pi-coding-agent";
import { getKeybindings, visibleWidth, type Component, type TUI } from "@earendil-works/pi-tui";
import "../src/index.ts";
import { openBalanceMenu } from "../src/menu.ts";
import { registry } from "../src/providers/registry.ts";
import { sub2apiProvider } from "../src/providers/sub2api.ts";
import { setLanguage } from "../src/i18n/index.ts";
import { DEFAULT_CONFIG, type BalanceConfig, type ProviderSupport } from "../src/types.ts";

type MenuComponent = Component & { dispose?(): void };
type Factory = (tui: TUI, theme: Theme, kb: ReturnType<typeof getKeybindings>, done: () => void) => MenuComponent | Promise<MenuComponent>;

function harness(t: TestContext, onChange: (cfg: BalanceConfig) => Promise<void> = async () => {}) {
  setLanguage("en");
  const agentDir = process.env.PI_CODING_AGENT_DIR;
  process.env.PI_CODING_AGENT_DIR = join(tmpdir(), `pi-balance-menu-${randomUUID()}`);
  t.after(() => {
    setLanguage("en");
    if (agentDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = agentDir;
  });
  const closed = Promise.withResolvers<void>();
  let component: MenuComponent;
  let opens = 0;
  let renders = 0;
  let allCalls = 0;
  let availableCalls = 0;
  const terminal = { rows: 24 };
  const model = { provider: "deepseek", id: "deepseek-chat", baseUrl: "https://api.deepseek.com/v1" };
  const ctx = {
    mode: "tui", hasUI: true, model,
    modelRegistry: {
      getAll: () => { allCalls++; return [model]; },
      getAvailable: () => { availableCalls++; return [model]; },
    },
    ui: {
      custom: async (factory: Factory) => {
        opens++;
        component = await factory(
          { terminal, requestRender: () => { renders++; } } as unknown as TUI,
          { fg: (_color: string, text: string) => text, bold: (text: string) => text } as unknown as Theme,
          getKeybindings(), () => closed.resolve(),
        );
        await closed.promise;
        component.dispose?.();
      },
      select: () => { throw new Error("TUI menu must not reopen select()"); },
      notify: t.mock.fn(),
    },
  } as unknown as ExtensionContext;
  t.after(() => { component?.handleInput?.("\x1b"); component?.dispose?.(); });
  const start = () => openBalanceMenu({} as ExtensionAPI, ctx, DEFAULT_CONFIG, onChange);
  const lines = (width = 80) => component.render(width);
  const selected = () => lines().find((line) => line.startsWith("→ ")) ?? "";
  const focus = (text: string) => {
    for (let i = 0; i < 100; i++) {
      if (selected().includes(text)) return;
      component.handleInput!("\x1b[B");
    }
    assert.fail(`Could not find ${text}; selected ${selected()}`);
  };
  const choose = (text: string) => { focus(text); component.handleInput!("\r"); };
  return {
    ctx, terminal, start, lines, selected, focus, choose,
    input: (key: string) => component.handleInput!(key),
    invalidate: () => component.invalidate(),
    opens: () => opens, renders: () => renders,
    allCalls: () => allCalls, availableCalls: () => availableCalls,
  };
}

test("menu stays mounted and preserves selection while toggling with slow callbacks", async (t) => {
  const pending = Promise.withResolvers<void>();
  const changes: BalanceConfig[] = [];
  const h = harness(t, async (cfg) => { changes.push(cfg); await pending.promise; });
  const menu = h.start();
  await setImmediate();
  assert.equal(h.allCalls(), 1);
  assert.equal(h.availableCalls(), 1, "share one availability snapshot across providers");
  h.choose("▶ DeepSeek");
  assert.match(h.selected(), /▼ DeepSeek/);
  h.choose("Display - DeepSeek");
  assert.match(h.selected(), /○ Display - DeepSeek/);
  assert.deepEqual(changes[0].disabledProviders, ["deepseek"]);
  h.input("\r");
  assert.match(h.selected(), /◉ Display - DeepSeek/);
  assert.deepEqual(changes[1].disabledProviders, []);
  assert.equal(h.opens(), 1);
  assert.equal(h.availableCalls(), 1, "toggles must not recheck all credentials");
  h.input("\x1b");
  await menu;
  pending.resolve();
});

test("menu appears before support completes and ignores updates after close", async (t) => {
  const pending = Promise.withResolvers<ProviderSupport>();
  const provider = registry.get("apizn")!;
  t.mock.method(provider, "getSupport", () => pending.promise);
  const h = harness(t);
  const menu = h.start();
  await setImmediate();
  h.focus("APIZN");
  assert.match(h.selected(), /checking/);
  h.choose("▶ DeepSeek");
  assert.match(h.selected(), /▼ DeepSeek/);
  h.input("\x1b");
  await menu;
  const renders = h.renders();
  pending.resolve({ provider: provider.definition, configured: true, enabled: true, details: [] });
  await setImmediate();
  assert.equal(h.renders(), renders);
});

test("translated refresh/back actions use stable IDs and refresh actually reloads support", async (t) => {
  const changes: BalanceConfig[] = [];
  const h = harness(t, async (cfg) => { changes.push(cfg); });
  setLanguage("zh-CN");
  const menu = h.start();
  await setImmediate();
  h.choose("刷新");
  await setImmediate();
  assert.equal(h.availableCalls(), 2);
  assert.equal(changes.length, 1);
  h.choose("返回");
  await menu;
  assert.equal(h.opens(), 1);
});

test("TUI cycles all NewAPI token display modes without reopening the menu", async (t) => {
  const changes: BalanceConfig[] = [];
  const h = harness(t, async (cfg) => { changes.push(cfg); });
  setLanguage("zh-CN");
  const menu = h.start();
  await setImmediate();
  h.choose("▶ NewAPI");
  h.choose("令牌额度: 自动");
  assert.match(h.selected(), /令牌额度: 始终显示/);
  h.input("\r");
  assert.match(h.selected(), /令牌额度: 隐藏/);
  h.input("\r");
  assert.match(h.selected(), /令牌额度: 自动/);
  assert.deepEqual(changes.map((cfg) => cfg.newApiTokenDisplay), ["always", "hidden", "auto"]);
  assert.equal(h.opens(), 1);
  h.input("\x1b");
  await menu;
});

test("menu keeps lines within narrow widths and preserves focus on resize/invalidation", async (t) => {
  const h = harness(t);
  const menu = h.start();
  await setImmediate();
  h.choose("▶ DeepSeek");
  h.focus("Display - DeepSeek");
  for (const width of [1, 8, 24, 80]) {
    assert.ok(h.lines(width).every((line) => visibleWidth(line) <= width));
  }
  h.terminal.rows = 10;
  h.lines();
  h.invalidate();
  assert.match(h.selected(), /Display - DeepSeek/);
  h.input("\x1b");
  await menu;
});

test("a failed support check does not hide the rest of the menu", async (t) => {
  t.mock.method(registry.get("apizn")!, "getSupport", () => { throw new Error("auth unavailable"); });
  const h = harness(t);
  const menu = h.start();
  await setImmediate();
  h.focus("APIZN");
  assert.match(h.selected(), /not ready/);
  h.focus("DeepSeek");
  assert.doesNotMatch(h.selected(), /not ready/);
  h.input("\x1b");
  await menu;
});

test("RPC retains the select dialog instead of invoking unsupported custom UI", async (t) => {
  let calls = 0;
  const changes: BalanceConfig[] = [];
  const ctx = {
    mode: "rpc", modelRegistry: { getAll: () => [], getAvailable: () => [] },
    ui: {
      custom: () => { assert.fail("RPC custom() is unsupported"); },
      select: async (_title: string, options: string[]) => {
        calls++;
        if (calls === 1) return options.find((label) => label.includes("▶ NewAPI"));
        assert.ok(options.some((label) => label.includes("Display - NewAPI")));
        if (calls === 2) return options.find((label) => label.includes("Token quota: Auto"));
        assert.ok(options.some((label) => label.includes("Token quota: Always show")));
        return options.find((label) => label === "Back");
      },
      notify: t.mock.fn(),
    },
  } as unknown as ExtensionContext;
  await openBalanceMenu({} as ExtensionAPI, ctx, DEFAULT_CONFIG, async (cfg) => { changes.push(cfg); });
  assert.equal(calls, 3);
  assert.deepEqual(changes.map((cfg) => cfg.newApiTokenDisplay), ["always"]);
});

test("RPC display settings configure a custom separator, both stats and independent billing settings", async (t) => {
  let config = DEFAULT_CONFIG;
  const choices: string[] = [];
  const inputs: string[] = [];
  const notify = t.mock.fn();
  const model = { provider: "relay", id: "model-a" };
  const ctx = {
    mode: "rpc", model,
    modelRegistry: { getAll: () => [model], getAvailable: () => [] },
    sessionManager: { getEntries: () => [] },
    ui: {
      select: async (_title: string, options: string[]) => {
        const choice = choices.shift();
        const option = options.find((label) => choice !== undefined && label.includes(choice));
        assert.ok(option, `missing option ${choice}`);
        return option;
      },
      input: async () => inputs.shift(),
      notify,
    },
  } as unknown as ExtensionContext;
  async function menu(action: string[], values: string[] = []) {
    choices.push("▶ Display settings", ...action);
    inputs.push(...values);
    await openBalanceMenu({} as ExtensionAPI, ctx, config, async (next) => { config = next; });
    assert.deepEqual(choices, []);
    assert.deepEqual(inputs, []);
  }
  await menu(["Show estimated session cost", "Show subscription quota usage", "Quota separator", "Custom separator"], ["◆"]);
  assert.equal(config.separator, "◆");
  assert.equal(config.showSessionCost, true);
  assert.equal(config.showSubscriptionUsage, true);
  assert.match(String(notify.mock.calls[0].arguments[0]), /account-wide quota changes/);
  await menu(["Billing settings by provider", "relay", "Billing multiplier", "Manual currency conversion",
    "Model price overrides", "model-a", "Back"], ["1.5", "CNY", "7.2", "1, 2, 0.5, 3"]);
  assert.deepEqual(config.billing.relay, {
    multiplier: 1.5, usdRates: { CNY: 7.2 }, models: { "model-a": { input: 1, output: 2, cacheRead: 0.5, cacheWrite: 3 } },
  });
});

test("dedicated Sub2Api menu also toggles in place without awaiting balance IO", async (t) => {
  const pending = Promise.withResolvers<void>();
  const h = harness(t);
  const changes: BalanceConfig[] = [];
  const menu = sub2apiProvider.openCustomSubMenu!({} as ExtensionAPI, h.ctx, DEFAULT_CONFIG, async (cfg) => {
    changes.push(cfg);
    await pending.promise;
  });
  await setImmediate();
  h.choose("Display");
  assert.match(h.selected(), /○ Display/);
  h.input("\r");
  assert.match(h.selected(), /◉ Display/);
  assert.equal(changes.length, 2);
  h.input("\x1b");
  await menu;
  pending.resolve();
  assert.equal(h.opens(), 1);
});
