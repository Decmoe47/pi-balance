import { getAgentDir, type ExtensionAPI, type ExtensionContext } from "@earendil-works/pi-coding-agent";
import type { Api, Model } from "@earendil-works/pi-ai";
import { join } from "node:path";
import type { BalanceResult, BalanceConfig, FetchContext } from "./types.js";
import {
  STATUS_KEY,
  DEFAULT_CONFIG,
  REFRESH_INTERVAL_MS,
} from "./types.js";
import {
  loadConfig,
  persistConfig,
  isProviderEnabled,
  setProviderEnabled,
} from "./config.js";
import { normalizeBaseUrl, hasHeader, formatBalance, formatNumber, quotaSeparator } from "./utils.js";
import { registry } from "./providers/registry.js";
import { openBalanceMenu, buildSupportReport } from "./menu.js";
import { resetSub2ApiProbeCache } from "./providers/sub2api.js";
import { t, setLanguage } from "./i18n/index.js";
import { PriceCatalog } from "./pricing.js";
import { ExchangeRates } from "./fx.js";
import { formatSessionCost, sessionCostUsd } from "./session-cost.js";
import { SubscriptionTracker } from "./subscription.js";
import { formatCodexUsageStatusline } from "./providers/codex.js";
import { formatKimiCodingStatus } from "./providers/moonshot.js";

// ══════════════════════════════════════════════════════════════
// Import provider modules to trigger auto-registration
// ══════════════════════════════════════════════════════════════
import "./providers/apizn.js";
import "./providers/deepseek.js";
import "./providers/openrouter.js";
import "./providers/sub2api.js";
import "./providers/codex.js";
import { configureNewApi, newApiProvider, querySettings } from "./providers/newapi.js";
registry.register(newApiProvider);

// ══════════════════════════════════════════════════════════════
// Re-exports for tests
// ══════════════════════════════════════════════════════════════
export { extractRemaining, getSub2ApiUsageUrls } from "./providers/sub2api.js";
export { extractMoonshotAvailableBalance } from "./providers/moonshot.js";
export { extractOpenRouterRemaining } from "./providers/openrouter.js";
export {
  normalizeBackendPayload,
  normalizeAppServerResponse,
  formatCodexUsageStatusline,
  selectCodexSnapshot,
} from "./providers/codex.js";

// ══════════════════════════════════════════════════════════════
// Main extension
// ══════════════════════════════════════════════════════════════

export default function (pi: ExtensionAPI) {
  let activeRequest: AbortController | undefined;
  let requestVersion = 0;
  let config: BalanceConfig = { ...DEFAULT_CONFIG };
  let currentCtx: ExtensionContext | undefined;
  let previousBalance: { amount: number; unit: string } | undefined;
  let refreshTimer: ReturnType<typeof setInterval> | undefined;
  let refreshQueued = false;
  let renderStatus: (() => void) | undefined;
  let catalogUpdate: Promise<boolean> | undefined;
  let fxUpdate: Promise<boolean> | undefined;
  const catalog = new PriceCatalog(join(getAgentDir(), "pi-balance", "models-dev.json"));
  const fx = new ExchangeRates(join(getAgentDir(), "pi-balance", "fx-rates.json"));
  const subscription = new SubscriptionTracker(pi);
  // Skip repeated Sub2API misses for models already identified as NewAPI.
  const knownNewApi = new WeakSet<Model<Api>>();

  const stopPolling = () => {
    clearInterval(refreshTimer);
    refreshTimer = undefined;
  };

  const abortAndClear = () => {
    activeRequest?.abort();
    activeRequest = undefined;
    refreshQueued = false;
  };

  const refreshBalance = async (showDelta = false) => {
    try {
      const ctx = currentCtx;
      if (!ctx) return;

      const version = ++requestVersion;
      const model = ctx.model;

      abortAndClear();
      subscription.select(model?.provider, config.showSubscriptionUsage, (kind) => isProviderEnabled(config, kind));

      if (!model) {
        renderStatus = undefined;
        ctx.ui.setStatus(STATUS_KEY, undefined);
        return;
      }

      if (config.showSessionCost && !catalogUpdate) {
        catalogUpdate = catalog.refresh();
        void catalogUpdate?.then((changed) => {
          if (changed && config.showSessionCost) renderStatus?.();
        }).catch(() => {}).finally(() => { catalogUpdate = undefined; });
      }
      if (config.showSessionCost && !fxUpdate) {
        fxUpdate = fx.refresh();
        void fxUpdate?.then((changed) => {
          if (changed && config.showSessionCost) renderStatus?.();
        }).catch(() => {}).finally(() => { fxUpdate = undefined; });
      }
      const controller = new AbortController();
      activeRequest = controller;

      try {
        const result = await fetchProviderBalance(ctx, model, config, knownNewApi, controller.signal);
        if (version !== requestVersion || controller.signal.aborted) return;

        const providerName = ctx.modelRegistry.getProviderDisplayName?.(model.provider) || model.provider;
        let statusText: string | undefined;
        let unit: string | undefined;
        if (result) {
          unit = result.unit;
          if ("text" in result) {
            statusText = result.text;
          } else if ("subscription" in result) {
            const deltas = config.showSubscriptionUsage
              ? subscription.observe(ctx, model.provider, result.subscription) : undefined;
            statusText = result.subscription.source === "kimi"
              ? formatKimiCodingStatus(result.subscription, config.separator, deltas)
              : formatCodexUsageStatusline(result.subscription, model, config.separator, deltas);
          } else {
            if ("detail" in result) {
              statusText = result.detail ? `${providerName}: ${result.detail}` : undefined;
            } else {
              const balanceStr = formatBalance(result);

              // Compute delta vs previous balance
              let deltaPart = "";
              if (showDelta && previousBalance?.unit === result.unit) {
                const delta = result.amount - previousBalance.amount;
                if (Math.abs(delta) >= 0.001) {
                  const sign = delta > 0 ? "▲" : "▼";
                  const color = delta > 0 ? "\u001b[34m" : "\u001b[31m";
                  const reset = "\u001b[39m";
                  const absDelta = formatNumber(Math.abs(delta), "0");
                  const unit = result.unit || "$";
                  deltaPart = ` ${color}${sign}${reset}${unit}${color}${absDelta}${reset}`;
                }
              }

              statusText = `${providerName}: ${balanceStr}${deltaPart}`;
            }
          }
        }
        renderStatus = () => {
          const owner = currentCtx;
          if (!owner) return;
          const cost = config.showSessionCost
            ? formatSessionCost(
              sessionCostUsd(owner, config, catalog), config, model.provider, unit, result?.usdRate,
              (currency) => fx.rate(currency),
            )
            : undefined;
          owner.ui.setStatus(STATUS_KEY, cost
            ? statusText ? statusText + quotaSeparator(config) + cost : `${providerName}: ${cost}`
            : statusText);
        };
        renderStatus();

        // Update previous balance for next comparison
        if (result && "amount" in result) {
          previousBalance = { amount: result.amount, unit: result.unit };
        }
      } catch {
        if (version === requestVersion) {
          renderStatus = undefined;
          ctx.ui.setStatus(STATUS_KEY, undefined);
        }
      } finally {
        if (version === requestVersion) {
          activeRequest = undefined;
          if (refreshQueued) {
            refreshQueued = false;
            refreshInBackground();
          }
        }
      }
    } catch (err) {
      // ctx is stale after session replacement/reload — stop
      if (err instanceof Error && err.message.includes("stale after session")) {
        currentCtx = undefined;
        renderStatus = undefined;
        stopPolling();
        requestVersion++;
        abortAndClear();
        return;
      }
      throw err;
    }
  };

  // Coalesce lifecycle events without aborting a request that is still fetching.
  // A queued refresh observes charges that may have arrived during that request.
  const refreshInBackground = () => {
    if (activeRequest) {
      refreshQueued = true;
      return;
    }
    void refreshBalance(true);
  };

  // Menu changes persist synchronously, but never wait for remote balance APIs.
  const applyMenuConfig = async (nextConfig: BalanceConfig) => {
    config = nextConfig;
    await persistConfig(pi, config);
    void refreshBalance().catch((error: unknown) => {
      currentCtx?.ui.notify(String(error), "error");
    });
  };

  // ── Command registration ─────────────────────────────────

  pi.registerCommand("balance", {
    description: "pi-balance: status / enable|disable|toggle <provider> / newapi / sub2api / refresh / lang <zh-CN|en>",
    getArgumentCompletions: (prefix: string) => {
      const trimmed = prefix.trim();
      // Provider names for enable/disable/toggle
      const providerNames = registry.getAll().map((p) => p.definition.label);
      const providerKeys = registry.getAll().map((p) => p.key);

      if (trimmed.startsWith("enable ")) {
        const partial = trimmed.slice("enable ".length);
        return providerNames
          .filter((n) => n.toLowerCase().startsWith(partial.toLowerCase()))
          .map((n) => ({ value: `enable ${n}`, label: `enable ${n}` }));
      }
      if (trimmed.startsWith("disable ")) {
        const partial = trimmed.slice("disable ".length);
        return providerNames
          .filter((n) => n.toLowerCase().startsWith(partial.toLowerCase()))
          .map((n) => ({ value: `disable ${n}`, label: `disable ${n}` }));
      }
      if (trimmed.startsWith("toggle ")) {
        const partial = trimmed.slice("toggle ".length);
        return providerNames
          .filter((n) => n.toLowerCase().startsWith(partial.toLowerCase()))
          .map((n) => ({ value: `toggle ${n}`, label: `toggle ${n}` }));
      }
      if (trimmed.startsWith("lang ")) {
        const partial = trimmed.slice("lang ".length);
        const langs = ["zh-CN", "en"];
        return langs
          .filter((l) => l.toLowerCase().startsWith(partial.toLowerCase()))
          .map((l) => ({ value: `lang ${l}`, label: `lang ${l}` }));
      }

      const commands = ["status", "refresh", "enable ", "disable ", "toggle ", "newapi", "sub2api", "sub2api rescan", "lang "];
      return commands
        .filter((c) => c.startsWith(trimmed))
        .map((c) => ({ value: c, label: c }));
    },
    handler: async (args, ctx) => {
      const action = args.trim().toLowerCase();

      currentCtx = ctx;
      config = await loadConfig(ctx);

      // refresh
      if (action === "refresh") {
        previousBalance = undefined;
        await refreshBalance();
        ctx.ui.notify(t("balance_refreshed"), "info");
        return;
      }

      // status — show support report
      // menu — open interactive menu (hasUI check)
      if (action === "" && ctx.hasUI) {
        await openBalanceMenu(pi, ctx, config, applyMenuConfig);
        return;
      }

      // status — show support report
      if (action === "status") {
        ctx.ui.notify(await buildSupportReport(ctx, config), "info");
        return;
      }

      if (action === "newapi" && ctx.hasUI) {
        if (await configureNewApi(ctx)) await refreshBalance();
        return;
      }

      // sub2api sub-menu
      if (action === "sub2api") {
        const sub2apiProvider = registry.get("sub2api");
        if (sub2apiProvider?.openCustomSubMenu) {
          await sub2apiProvider.openCustomSubMenu(pi, ctx, config, applyMenuConfig);
        }
        return;
      }

      // sub2api rescan
      if (action === "sub2api rescan" || action === "rescan sub2api") {
        resetSub2ApiProbeCache();
        ctx.ui.notify(t("sub2api_cache_cleared"), "info");
        // Open Sub2Api sub-menu after rescan
        const sub2apiProvider = registry.get("sub2api");
        if (sub2apiProvider?.openCustomSubMenu) {
          await sub2apiProvider.openCustomSubMenu(pi, ctx, config, applyMenuConfig);
        }
        return;
      }

      // enable <provider>
      if (action.startsWith("enable ")) {
        const providerArg = action.slice("enable ".length);
        const provider = registry.findByFuzzyName(providerArg);
        if (!provider) {
          ctx.ui.notify(t("unknown_provider", { name: providerArg }), "error");
          return;
        }
        config = setProviderEnabled(config, provider.key, true);
        await persistConfig(pi, config);
        await refreshBalance();
        ctx.ui.notify(t("provider_enabled", { label: provider.definition.label }), "info");
        return;
      }

      // disable <provider>
      if (action.startsWith("disable ")) {
        const providerArg = action.slice("disable ".length);
        const provider = registry.findByFuzzyName(providerArg);
        if (!provider) {
          ctx.ui.notify(t("unknown_provider", { name: providerArg }), "error");
          return;
        }
        config = setProviderEnabled(config, provider.key, false);
        await persistConfig(pi, config);
        await refreshBalance();
        ctx.ui.notify(t("provider_disabled", { label: provider.definition.label }), "info");
        return;
      }

      // toggle <provider>
      if (action.startsWith("toggle ")) {
        const providerArg = action.slice("toggle ".length);
        const provider = registry.findByFuzzyName(providerArg);
        if (!provider) {
          ctx.ui.notify(t("unknown_provider", { name: providerArg }), "error");
          return;
        }
        config = setProviderEnabled(
          config,
          provider.key,
          !isProviderEnabled(config, provider.key),
        );
        await persistConfig(pi, config);
        ctx.ui.notify(
          t("provider_toggled", {
            label: provider.definition.label,
            status: isProviderEnabled(config, provider.key)
              ? t("status_enabled")
              : t("status_disabled"),
          }),
          "info",
        );
        return;
      }

      // lang <zh-CN|en> — switch language
      if (action.startsWith("lang ")) {
        const langArg = action.slice("lang ".length).trim();
        if (langArg === "zh-cn" || langArg === "zh" || langArg === "cn") {
          setLanguage("zh-CN");
          ctx.ui.notify(t("lang_switched_zh"), "info");
        } else if (langArg === "en" || langArg === "english") {
          setLanguage("en");
          ctx.ui.notify(t("lang_switched_en"), "info");
        } else {
          ctx.ui.notify(t("lang_unsupported", { name: langArg }), "error");
        }
        if (config.showSessionCost) renderStatus?.();
        return;
      }

      // unknown → show status
      ctx.ui.notify(await buildSupportReport(ctx, config), "info");
    },
  });

  // ── Lifecycle events ────────────────────────────────────

  pi.on("session_start", async (_event, ctx) => {
    stopPolling();
    currentCtx = ctx;
    config = await loadConfig(ctx);
    subscription.restore(ctx);
    previousBalance = undefined;
    renderStatus = undefined;
    ctx.ui.setStatus(STATUS_KEY, undefined);
    void refreshBalance();
  });

  pi.on("model_select", async (_event, ctx) => {
    currentCtx = ctx;
    config = await loadConfig(ctx);
    previousBalance = undefined;
    renderStatus = undefined;
    ctx.ui.setStatus(STATUS_KEY, undefined);
    void refreshBalance();
  });

  pi.on("agent_start", async (_event, ctx) => {
    currentCtx = ctx;
    stopPolling();
    refreshTimer = setInterval(() => {
      // Slow requests can outlast the interval, especially with CLI fallback.
      if (!activeRequest) refreshInBackground();
    }, REFRESH_INTERVAL_MS);
    refreshTimer.unref();
    refreshInBackground();
  });

  pi.on("message_end", async (event, ctx) => {
    if (event.message.role !== "assistant") return;
    currentCtx = ctx;
    refreshInBackground();
  });

  // message_end triggers the existing fetch before Pi persists the message.
  // Repaint on the persisted turn boundary without any additional fetch.
  pi.on("turn_end", async (_event, ctx) => {
    currentCtx = ctx;
    if (config.showSessionCost) renderStatus?.();
  });

  pi.on("agent_end", async (_event, ctx) => {
    currentCtx = ctx;
    stopPolling();
    refreshInBackground();
  });

  pi.on("session_shutdown", async (_event, ctx) => {
    currentCtx = undefined;
    renderStatus = undefined;
    stopPolling();
    requestVersion++;
    abortAndClear();
    try {
      ctx.ui.setStatus(STATUS_KEY, undefined);
    } catch {
      // ctx may be stale after session replacement — ignore
    }
  });
}

// ══════════════════════════════════════════════════════════════
// Balance fetch orchestration
// ══════════════════════════════════════════════════════════════

async function fetchProviderBalance(
  ctx: ExtensionContext,
  model: Model<Api>,
  config: BalanceConfig,
  knownNewApi: WeakSet<Model<Api>>,
  signal?: AbortSignal,
): Promise<BalanceResult | undefined> {
  const baseUrl = normalizeBaseUrl(model.baseUrl);
  if (!baseUrl) return undefined;

  const oauth = ctx.modelRegistry.isUsingOAuth?.(model);
  const official = registry.get("codex")!.shouldTry(model, baseUrl);
  const newApi = !oauth && !official && isProviderEnabled(config, "newapi")
    ? querySettings(model.provider, baseUrl) : {};
  const custom = Object.keys(newApi).length > 0;
  if (oauth && !official && !registry.get("moonshot")?.shouldTry(model, baseUrl)) return;
  const auth = await ctx.modelRegistry.getApiKeyAndHeaders(model);
  if (!auth.ok && !custom) return;
  if (auth.ok && auth.baseUrl && new URL(auth.baseUrl).origin !== new URL(baseUrl).origin) return;
  const resolved = auth.ok ? auth : { headers: undefined, apiKey: undefined };

  const headers: Record<string, string> = {
    Accept: "application/json",
    ...(model.headers ?? {}),
    ...(resolved.headers ?? {}),
  };
  if (resolved.apiKey && !hasHeader(headers, "authorization")) {
    headers.Authorization = `Bearer ${resolved.apiKey}`;
  }

  const context: FetchContext = { model, baseUrl, headers, config, newApi, registry: ctx.modelRegistry };
  if (official) {
    if (!isProviderEnabled(config, "codex")) return;
    if (!oauth) {
      if (model.provider !== "openai-codex" || !config.codexAppServerFallback) return;
      context.headers = {};
    }
    return registry.get("codex")!.fetchBalance(context, signal);
  }
  if (custom) return newApiProvider.fetchBalance(context, signal);

  // Try dedicated balance APIs before probing generic compatibility endpoints.
  const order = knownNewApi.has(model) ? ["newapi", "sub2api"] : ["sub2api", "newapi"];
  const generic = (key: string) => order.indexOf(key) + 1;
  const providers = [...registry.getAll()].sort((a, b) => generic(a.key) - generic(b.key));

  for (const provider of providers) {
    if (signal?.aborted || (oauth && generic(provider.key))) return undefined;
    if (!isProviderEnabled(config, provider.key)) continue;
    if (!provider.shouldTry(model, baseUrl)) continue;
    const result = await provider.fetchBalance(context, signal);
    if (provider.key === "newapi" && !signal?.aborted) {
      if (result) knownNewApi.add(model);
      else knownNewApi.delete(model);
    }
    if (result) return result;
  }

  return undefined;
}
