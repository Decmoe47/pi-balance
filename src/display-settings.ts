import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { billingFor, validSeparator } from "./config.js";
import { t } from "./i18n/index.js";
import { parsePrices, priceNumber } from "./pricing.js";
import type { BalanceConfig, ProviderBilling } from "./types.js";

export const subscriptionWarning =
  "Subscription usage is based on account-wide quota changes and may be inaccurate when other sessions or clients are active.";

export type DisplayEditor = "separator" | "billing";

export async function openDisplayEditor(
  editor: DisplayEditor, ctx: ExtensionContext, config: BalanceConfig,
  save: (next: BalanceConfig) => Promise<void>,
) {
  const back = t("menu_back");
  const invalid = () => ctx.ui.notify(t("display_invalid"), "error");
  if (editor === "separator") {
    const custom = t("display_custom");
    const choice = await ctx.ui.select(t("display_separator"), ["·", "/", "|", custom, back]);
    if (!choice || choice === back) return;
    const value = choice === custom ? (await ctx.ui.input(custom, config.separator))?.trim() : choice;
    if (value === undefined) return;
    if (!validSeparator(value)) return invalid();
    await save({ ...config, separator: value });
    return;
  }

  const models = new Map<string, Set<string>>();
  const add = (provider: string, id: string) => {
    if (!models.has(provider)) models.set(provider, new Set());
    models.get(provider)!.add(id);
  };
  for (const model of ctx.modelRegistry.getAll()) add(model.provider, model.id);
  if (ctx.model) add(ctx.model.provider, ctx.model.id);
  for (const entry of ctx.sessionManager.getEntries()) {
    if (entry.type === "message" && entry.message.role === "assistant") add(entry.message.provider, entry.message.model);
  }
  for (const [provider, billing] of Object.entries(config.billing)) {
    if (!models.has(provider)) models.set(provider, new Set());
    for (const id of Object.keys(billing.models ?? {})) add(provider, id);
  }

  const providers = [...models.keys()].sort();
  if (ctx.model) {
    providers.splice(providers.indexOf(ctx.model.provider), 1);
    providers.unshift(ctx.model.provider);
  }
  const picked = await ctx.ui.select(t("display_billing_provider"), [
    ...providers.map((id) => `${id}${id === ctx.model?.provider ? " ✓" : ""}`), back,
  ]);
  const provider = picked && providers.find((id) => picked === `${id}${id === ctx.model?.provider ? " ✓" : ""}`);
  if (!provider || picked === back) return;
  let current = billingFor(config, provider);
  const store = async (next: ProviderBilling) => {
    current = next;
    config = { ...config, billing: { ...config.billing, [provider]: next } };
    await save(config);
  };
  const fx = t("display_fx");
  const prices = t("display_prices");
  while (true) {
    const multiplier = `${t("display_multiplier")}: ${current.multiplier ?? "1.0"}`;
    const choice = await ctx.ui.select(`${t("display_billing")} — ${provider}`, [multiplier, fx, prices, back]);
    if (!choice || choice === back) return;
    if (choice === multiplier) {
      const raw = (await ctx.ui.input(t("display_multiplier"), String(current.multiplier ?? 1)))?.trim();
      if (raw === undefined) continue;
      const value = raw ? priceNumber(Number(raw)) : undefined;
      if (raw && value === undefined) { invalid(); continue; }
      await store({ ...current, multiplier: value });
    } else if (choice === fx) {
      const key = (await ctx.ui.input(t("display_fx_unit"), Object.keys(current.usdRates ?? {})[0] ?? "CNY"))
        ?.trim().toUpperCase();
      if (key === undefined) continue;
      if (!validSeparator(key) || key === "$" || key === "USD") { invalid(); continue; }
      const unit = key === "¥" ? "CNY" : key;
      const usdRates = { ...current.usdRates };
      const existing = Object.hasOwn(usdRates, unit) ? usdRates[unit] : undefined;
      const raw = (await ctx.ui.input(t("display_fx_value", { unit }), existing?.toString()))?.trim();
      if (raw === undefined) continue;
      if (!raw) delete usdRates[unit];
      else {
        const rate = priceNumber(Number(raw));
        if (!rate) { invalid(); continue; }
        Object.defineProperty(usdRates, unit, { value: rate, enumerable: true, configurable: true, writable: true });
      }
      await store({ ...current, usdRates });
    } else if (choice === prices) {
      const modelOptions = [...models.get(provider)!].sort().map((id) => ({
        id, label: `${id}${current.models && Object.hasOwn(current.models, id) ? " ✓" : ""}`,
      }));
      const picked = await ctx.ui.select(prices, [...modelOptions.map(({ label }) => label), back]);
      const model = picked === back ? undefined : modelOptions.find(({ label }) => label === picked);
      if (!model) continue;
      const overrides = { ...current.models };
      const old = Object.hasOwn(overrides, model.id) ? overrides[model.id] : undefined;
      const raw = (await ctx.ui.input(t("display_prices_input"),
        old && [old.input, old.output, old.cacheRead, old.cacheWrite].join(", ")))?.trim();
      if (raw === undefined) continue;
      if (!raw) delete overrides[model.id];
      else {
        const values = raw.split(",").map((part) => part.trim());
        const [input, output, cacheRead, cacheWrite] = values.map(Number);
        const value = values.length === 4 && values.every(Boolean)
          ? parsePrices({ input, output, cacheRead, cacheWrite }) : undefined;
        if (!value) { invalid(); continue; }
        Object.defineProperty(overrides, model.id, { value, enumerable: true, configurable: true, writable: true });
      }
      await store({ ...current, models: overrides });
    }
  }
}
