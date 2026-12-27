import type { AssistantMessage, Model, Api } from "@earendil-works/pi-ai";
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { billingFor } from "./config.js";
import { deepseekPeakMultiplier, isDirectDeepSeek } from "./deepseek-pricing.js";
import { currencyCode } from "./fx.js";
import { t } from "./i18n/index.js";
import { priceNumber, type ModelRates, type PriceCatalog } from "./pricing.js";
import type { BalanceConfig } from "./types.js";
import { formatBalance } from "./utils.js";

const buckets = ["input", "output", "cacheRead", "cacheWrite"] as const;

export function estimateMessage(
  message: AssistantMessage, config: BalanceConfig, catalog: Pick<PriceCatalog, "find">,
  model?: Model<Api>,
): number | undefined {
  const usage = message.usage;
  const counts = buckets.map((key) => priceNumber(usage?.[key]));
  if (!usage || counts.some((count) => count === undefined)) return;
  if (counts.every((count) => count === 0)) {
    // No usage from a failed/cancelled request. A successful response with no
    // usage may instead be a relay that doesn't report tokens.
    return message.stopReason === "error" || message.stopReason === "aborted" ? 0 : undefined;
  }
  const billing = billingFor(config, message.provider);
  const override = billing.models && Object.hasOwn(billing.models, message.model)
    ? billing.models[message.model] : undefined;
  const totalInput = usage.input + usage.cacheRead + usage.cacheWrite;
  const original = override ? undefined : (
    (message.responseModel && catalog.find(message.provider, message.responseModel)) ||
    catalog.find(message.provider, message.model)
  );
  const pi = model?.cost;
  const piTier = pi?.tiers?.reduce<typeof pi.tiers[number] | undefined>((best, tier) =>
    totalInput > tier.inputTokensAbove && (!best || tier.inputTokensAbove > best.inputTokensAbove) ? tier : best, undefined);
  // Pi uses an all-zero price object for models with no configured pricing.
  const piRates = buckets.some((key) => (priceNumber(piTier?.[key] ?? pi?.[key]) ?? 0) > 0)
    ? piTier ?? pi : undefined;
  const rates: ModelRates | undefined = override ?? original?.tiers?.find((tier) => totalInput > tier.threshold)?.rates ?? original;
  const ordinary = (key: typeof buckets[number]) => priceNumber(rates?.[key]) ??
    priceNumber(piRates?.[key]);
  const recorded = usage.cost;
  const longWrite = Math.min(priceNumber(usage.cacheWrite1h) ?? 0, usage.cacheWrite);
  const inputRate = ordinary("input");
  const longRate = override?.cacheWrite ?? rates?.cacheWrite1h ??
    (inputRate === undefined ? undefined : inputRate * 2);
  // Manual overrides are exact prices; automatic peak pricing only applies to
  // direct DeepSeek calls whose catalog/Pi prices use the off-peak base rate.
  const peak = !override && isDirectDeepSeek(message.provider, model)
    ? deepseekPeakMultiplier(message.timestamp) : 1;

  let usd = 0;
  for (const [i, key] of buckets.entries()) {
    const count = counts[i]!;
    if (count === 0) continue;
    const rate = ordinary(key);
    const shortCount = key === "cacheWrite" ? count - longWrite : count;
    const longCount = key === "cacheWrite" ? longWrite : 0;
    if ((shortCount && rate === undefined) || (longCount && longRate === undefined)) {
      const prior = priceNumber(recorded?.[key]);
      if (!prior) return;
      usd += prior * peak;
    } else {
      usd += (shortCount * (rate ?? 0) + longCount * (longRate ?? 0)) * peak / 1_000_000;
    }
  }
  return priceNumber(usd * (billing.multiplier ?? 1));
}

export function sessionCostUsd(
  ctx: ExtensionContext, config: BalanceConfig, catalog: Pick<PriceCatalog, "find">,
): number | undefined {
  let total = 0;
  // Read persisted usage, not lifecycle event counts. This includes actual calls
  // made on other branches of the same session and survives compaction / reload.
  const seen = new Set<string>();
  for (const entry of ctx.sessionManager.getEntries()) {
    if (entry.type !== "message" || entry.message.role !== "assistant" || seen.has(entry.id)) continue;
    seen.add(entry.id);
    const message = entry.message;
    const model = ctx.model?.provider === message.provider && ctx.model?.id === message.model
      ? ctx.model : ctx.modelRegistry.find?.(message.provider, message.model);
    const amount = estimateMessage(message, config, catalog, model);
    if (amount === undefined) return;
    total += amount;
  }
  return priceNumber(total);
}

export function formatSessionCost(
  usd: number | undefined, config: BalanceConfig, provider: string, unit = "$", relayRate?: number,
  fxRate?: (currency: string) => number | undefined,
): string {
  const key = currencyCode(unit);
  const amount = priceNumber(usd);
  if (amount === undefined) return `${t("session_cost")}: ${t("session_cost_unknown")}`;
  const manual = billingFor(config, provider).usdRates;
  const manualRate = manual && Object.hasOwn(manual, key) ? priceNumber(manual[key]) : undefined;
  const rate = key === "USD" ? 1 : priceNumber(relayRate) ?? manualRate ?? priceNumber(fxRate?.(key));
  const converted = rate === undefined ? (amount === 0 ? 0 : undefined) : priceNumber(amount * rate);
  if (converted !== undefined) {
    return `${t("session_cost")}: ${formatBalance({ amount: converted, unit })}`;
  }
  // Prices are USD-based. When the balance currency has no conversion rate,
  // keep the estimate useful by showing USD instead of reporting it as unknown.
  return `${t("session_cost")}: ${formatBalance({ amount, unit: "$" })}`;
}
