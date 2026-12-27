import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import type { Api, Model } from "@earendil-works/pi-ai";
import type { BalanceConfig, BalanceResult, FetchContext, ProviderSupport } from "../types.js";
import { formatBalance, getJson, getRecord } from "../utils.js";
import { t } from "../i18n/index.js";
import { registry } from "./registry.js";
import type { BalanceProvider } from "./types.js";

function matchesApizn(model: Model<Api>, baseUrl: string): boolean {
  if (/^(?:apizn(?:-.+)?|zn)$/i.test(model.provider)) return true;
  try {
    const host = new URL(baseUrl).hostname.toLowerCase();
    return host === "apizn.com" || host.endsWith(".apizn.com");
  } catch {
    return false;
  }
}

export function getRoot(baseUrl: string): string {
  // Keep reverse-proxy path prefixes and use the configured API host, not the
  // public frontend address (which need not be the same host).
  return baseUrl.replace(/\/+$/, "")
    .replace(/\/(?:chat\/completions|messages|responses)$/i, "")
    .replace(/\/v1(?:beta)?$/i, "");
}

function number(value: unknown): number | undefined {
  if (typeof value !== "number" && typeof value !== "string") return undefined;
  if (typeof value === "string" && !value.trim()) return undefined;
  const result = Number(value);
  return Number.isFinite(result) ? result : undefined;
}

export function payload(value: unknown): Record<string, unknown> | undefined {
  const record = getRecord(value);
  if (!record || record.success === false || record.code === false || record.error) return undefined;
  return getRecord(record.data);
}

type Display = { unit: string; quotaPerUnit: number; rate: number };

export function getDisplay(value: unknown): Display | undefined {
  const status = payload(value);
  if (!status) return undefined;
  if (status.quota_display_type === "TOKENS") return { unit: "tokens ", quotaPerUnit: 1, rate: 1 };
  const quotaPerUnit = number(status.quota_per_unit);
  if (quotaPerUnit === undefined || quotaPerUnit <= 0) return undefined;
  if (status.quota_display_type === "USD") return { unit: "$", quotaPerUnit, rate: 1 };
  if (status.quota_display_type === "CNY") {
    const rate = number(status.usd_exchange_rate);
    if (rate !== undefined && rate > 0) return { unit: "¥", quotaPerUnit, rate };
  }
  if (status.quota_display_type === "CUSTOM") {
    const unit = typeof status.custom_currency_symbol === "string" ? status.custom_currency_symbol.trim() : "";
    const rate = number(status.custom_currency_exchange_rate);
    if (unit && unit.length <= 12 && !/\p{C}/u.test(unit) && rate !== undefined && rate > 0) {
      return { unit, quotaPerUnit, rate };
    }
  }
  return undefined;
}

export function quotaBalance(quota: unknown, display: Display): { amount: number; unit: string } | undefined {
  const amount = number(quota);
  if (amount === undefined) return undefined;
  const converted = amount / display.quotaPerUnit * display.rate;
  return Number.isFinite(converted) ? { amount: converted, unit: display.unit } : undefined;
}

export async function billingBalance(
  root: string, headers: Record<string, string>, unit: string, unlimited: boolean, signal?: AbortSignal,
) {
  const [subscription, usage] = await Promise.all([
    getJson(`${root}/v1/dashboard/billing/subscription`, headers, signal),
    getJson(`${root}/v1/dashboard/billing/usage`, headers, signal),
  ]);
  if (signal?.aborted) return undefined;
  const subscriptionRecord = getRecord(subscription);
  const usageRecord = getRecord(usage);
  const total = number(subscriptionRecord?.hard_limit_usd);
  const used = number(usageRecord?.total_usage);
  // New API represents an unlimited key with this synthetic billing limit;
  // it is not a funded account balance and must never appear as $100 million.
  const unlimitedSentinel = total === 100_000_000 && unlimited;
  if (!subscriptionRecord?.error && !usageRecord?.error &&
      subscriptionRecord?.success !== false && usageRecord?.success !== false &&
      !unlimitedSentinel && total !== undefined && used !== undefined) {
    // total_usage is in cents; *_usd fields follow the site's display currency.
    const amount = total - used / 100;
    if (Number.isFinite(amount)) return { amount, unit };
  }
}

export const apiznProvider: BalanceProvider = {
  key: "apizn",
  definition: {
    key: "apizn",
    label: "APIZN",
    description: t("desc_apizn"),
    enabledByDefault: true,
  },

  shouldTry: matchesApizn,

  async fetchBalance(context: FetchContext, signal?: AbortSignal): Promise<BalanceResult | undefined> {
    if (signal?.aborted) return undefined;
    const root = getRoot(context.baseUrl);
    const [status, tokenResponse] = await Promise.all([
      // Public site settings determine units. Never guess a fixed exchange rate
      // or send the model credentials to a different advertised server_address.
      getJson(`${root}/api/status`, { Accept: "application/json" }, signal),
      getJson(`${root}/api/usage/token/`, context.headers, signal),
    ]);
    if (signal?.aborted) return undefined;
    const display = getDisplay(status);
    if (!display) return undefined;
    const token = payload(tokenResponse);
    const accountBalance = quotaBalance(getRecord(token?.user_quota)?.total_available, display);
    const fx = context.config.showSessionCost && display.unit !== "tokens " && (display.unit !== "$" || display.rate !== 1)
      ? { usdRate: display.rate } : {};
    const detailUnit = context.config.showSessionCost ? { unit: display.unit, ...fx } : {};
    if (accountBalance) return { ...accountBalance, ...fx };

    // Older keys may not expose user_quota. New API's OpenAI-compatible billing
    // endpoints expose the account balance unless token-stat mode is enabled.
    const balance = await billingBalance(root, context.headers, display.unit, token?.unlimited_quota !== false, signal);
    if (signal?.aborted) return undefined;
    if (balance) {
      return payload(status)?.display_token_stat_enabled === true
        ? { detail: `Key ${formatBalance(balance)}`, ...detailUnit }
        : { ...balance, ...fx };
    }

    // Be explicit when only the key's quota, not the account wallet, is known.
    if (token?.unlimited_quota === true) return { detail: "Key ∞", ...detailUnit };
    const keyBalance = quotaBalance(token?.total_available, display);
    return keyBalance ? { detail: `Key ${formatBalance(keyBalance)}`, ...detailUnit } : undefined;
  },

  getSupport(ctx: ExtensionContext, _config: BalanceConfig): ProviderSupport {
    const matches = (model: Model<Api>) => matchesApizn(model, model.baseUrl ?? "");
    const hasModel = ctx.modelRegistry.getAll().some(matches);
    const configured = ctx.modelRegistry.getAvailable().some(matches);
    return {
      provider: this.definition,
      configured,
      enabled: true,
      details: [
        t(hasModel ? "support_model_found" : "support_model_not_found", { provider: "APIZN" }),
        t(configured ? "support_auth_available" : "support_auth_unavailable", { provider: "APIZN" }),
      ],
    };
  },
};

registry.register(apiznProvider);
