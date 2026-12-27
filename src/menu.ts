import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import type { BalanceConfig, ProviderSupport } from "./types.js";
import { configureNewApi } from "./providers/newapi.js";
import {
  isProviderEnabled, setProviderEnabled,
  isSub2ApiProviderEnabled, setSub2ApiProviderEnabled,
} from "./config.js";
import type { BalanceProvider, ExtraMenuAction } from "./providers/types.js";
import { registry } from "./providers/registry.js";
import { createSub2ApiDiscovery } from "./providers/sub2api.js";
import { openLiveMenu, type LiveMenuOption } from "./menu-ui.js";
import { t } from "./i18n/index.js";
import { openDisplayEditor, subscriptionWarning, type DisplayEditor } from "./display-settings.js";

function providerMatchesModel(provider: BalanceProvider, ctx: ExtensionContext): boolean {
  const model = ctx.model;
  if (!model) return false;
  if (provider.key === "newapi") return false;
  if (model.provider === provider.key) return true;
  if (provider.key === "sub2api") return false;
  return provider.shouldTry(model, model.baseUrl ?? "");
}

/** A single mounted menu: expansion and toggles never wait for network IO. */
export async function openBalanceMenu(
  _pi: ExtensionAPI,
  ctx: ExtensionContext,
  initialConfig: BalanceConfig,
  onConfigChange: (cfg: BalanceConfig) => Promise<void>,
): Promise<void> {
  let settings = false;
  let displayEditor: DisplayEditor | undefined;
  let latest = initialConfig;
  await openLiveMenu(ctx, "pi-balance", (update) => {
    const providers = registry.getAll();
    const expanded = new Set<string>();
    const extraActions = new Map<string, ExtraMenuAction>();
    let config = initialConfig;
    let supports: ProviderSupport[] | undefined;
    let disposed = false;
    let supportVersion = 0;
    const discovery = createSub2ApiDiscovery(ctx, update);
    const reportError = (error: unknown) => {
      if (!disposed) ctx.ui.notify(String(error), "error");
    };
    const loadSupports = () => {
      const version = ++supportVersion;
      void Promise.resolve().then(() => disposed ? [] : getAllSupports(ctx, config)).then((result) => {
        if (disposed || version !== supportVersion) return;
        supports = result;
        update();
      }).catch(reportError);
    };
    const apply = (next: BalanceConfig) => {
      latest = config = next;
      // Persistence happens immediately; balance requests must not block input.
      try { void onConfigChange(config).catch(reportError); }
      catch (error) { reportError(error); }
      update();
    };
    loadSupports();
    return {
      getOptions() {
        const options: LiveMenuOption[] = [{ value: "refresh", label: t("menu_refresh") }];
        const displayOpen = expanded.has("display-settings");
        options.push({ value: "display-settings", label: `${displayOpen ? "▼" : "▶"} ${t("display_settings")}` });
        if (displayOpen) {
          options.push(
            { value: "separator", label: `  ${t("display_separator")}: ${config.separator}` },
            { value: "session-cost", label: `  ${config.showSessionCost ? "◉" : "○"} ${t("display_session_cost")}` },
            { value: "subscription-usage", label: `  ${config.showSubscriptionUsage ? "◉" : "○"} ${t("display_subscription_usage")}` },
            { value: "subscription-note", label: `  ${t("display_subscription_note")}`, tone: "muted" },
            { value: "billing", label: `  ${t("display_billing")}` },
          );
        }
        extraActions.clear();
        for (const provider of providers) {
          const support = supports?.find((item) => item.provider.key === provider.key);
          const tone = support?.configured
            ? providerMatchesModel(provider, ctx) ? "current" as const : undefined
            : "muted" as const;
          const suffix = !supports ? ` (${t("menu_checking")})`
            : !support?.configured ? ` (${t("status_not_ready")})` : "";
          options.push({
            value: `expand:${provider.key}`,
            label: `${expanded.has(provider.key) ? "▼" : "▶"} ${provider.definition.label}${suffix}`,
            tone,
          });
          if (!expanded.has(provider.key)) continue;
          const enabled = isProviderEnabled(config, provider.key);
          options.push({
            value: `display:${provider.key}`,
            label: `  ${enabled ? "◉" : "○"} ${t("menu_display")} - ${provider.definition.label}`,
            tone: support?.configured ? undefined : "muted",
          });
          for (const action of provider.getExtraMenuActions?.(config, support ?? {
            provider: provider.definition, configured: false, enabled, details: [],
          }) ?? []) {
            const value = `extra:${provider.key}:${action.id}`;
            extraActions.set(value, action);
            options.push({ value, label: action.getLabel(config), tone });
          }
          if (provider.key === "newapi") options.push({ value: "settings", label: "  " + t("newapi_settings") });
          if (provider.key === "sub2api") options.push(...discovery.getOptions(config));
        }
        options.push({ value: "back", label: t("menu_back") });
        return options;
      },
      onSelect(value) {
        if (value === "display-settings") {
          if (!expanded.delete(value)) expanded.add(value);
          update();
          return;
        }
        if (value === "session-cost" || value === "subscription-usage") {
          if (value === "subscription-usage" && !config.showSubscriptionUsage) ctx.ui.notify(subscriptionWarning, "info");
          apply(value === "session-cost"
            ? { ...config, showSessionCost: !config.showSessionCost }
            : { ...config, showSubscriptionUsage: !config.showSubscriptionUsage });
          return;
        }
        if (value === "subscription-note") {
          ctx.ui.notify(subscriptionWarning, "info");
          return;
        }
        if (value === "separator" || value === "billing") {
          displayEditor = value;
          return "close";
        }
        if (value === "settings") {
          settings = true;
          return "close";
        }
        if (value === "refresh") {
          loadSupports();
          if (expanded.has("sub2api")) discovery.start(true);
          apply(config);
        } else if (value === "sub2api:rescan") {
          discovery.start(true);
        } else if (value.startsWith("sub2api:provider:")) {
          const name = value.slice("sub2api:provider:".length);
          apply(setSub2ApiProviderEnabled(config, name, !isSub2ApiProviderEnabled(config, name)));
        } else if (extraActions.has(value)) {
          apply(extraActions.get(value)!.onToggle(config));
        } else {
          const provider = providers.find((item) => value.endsWith(`:${item.key}`));
          if (!provider) return;
          if (value.startsWith("expand:")) {
            if (expanded.has(provider.key)) expanded.delete(provider.key);
            else {
              expanded.add(provider.key);
              if (provider.key === "sub2api") discovery.start();
            }
            update();
          } else if (value.startsWith("display:")) {
            apply(setProviderEnabled(config, provider.key, !isProviderEnabled(config, provider.key)));
          }
        }
      },
      dispose() {
        disposed = true;
        discovery.dispose();
      },
    };
  });
  if (displayEditor) await openDisplayEditor(displayEditor, ctx, latest, onConfigChange);
  if (settings && await configureNewApi(ctx)) await onConfigChange(latest);
}

// Support checks share a registry snapshot and run once on open / explicit refresh.
export async function getAllSupports(
  ctx: ExtensionContext,
  config: BalanceConfig,
): Promise<ProviderSupport[]> {
  const models = ctx.modelRegistry.getAll();
  const available = ctx.modelRegistry.getAvailable();
  const modelRegistry = new Proxy(ctx.modelRegistry, {
    get(target, property) {
      if (property === "getAll") return () => models;
      if (property === "getAvailable") return () => available;
      const value: unknown = Reflect.get(target, property, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  const supportCtx = { ...ctx, modelRegistry };
  return Promise.all(registry.getAll().map(async (provider) => {
    try {
      const support = await provider.getSupport(supportCtx, config);
      return { ...support, enabled: isProviderEnabled(config, provider.key) };
    } catch (error) {
      return {
        provider: provider.definition, configured: false,
        enabled: isProviderEnabled(config, provider.key), details: [String(error)],
      };
    }
  }));
}

export async function buildSupportReport(ctx: ExtensionContext, config: BalanceConfig): Promise<string> {
  return (await getAllSupports(ctx, config)).map((support) => {
    const enabled = support.enabled ? t("status_enabled") : t("status_disabled");
    const configured = support.configured ? t("status_available") : t("status_not_ready");
    return `${support.provider.label}: ${enabled} / ${configured}\n  ${support.details.join("；")}`;
  }).join("\n\n");
}
