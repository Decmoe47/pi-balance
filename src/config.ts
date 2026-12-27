import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { getAgentDir } from "@earendil-works/pi-coding-agent";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import type {
  BalanceConfig,
  ProviderKey,
  ProviderDefinition,
  ProviderBilling,
} from "./types.js";
import {
  CONFIG_ENTRY_TYPE,
  DEFAULT_CONFIG,
  PROVIDER_KEYS,
} from "./types.js";
import { getRecord } from "./utils.js";
import { parsePrices, priceNumber } from "./pricing.js";

const PROVIDER_KEY_SET = new Set<string>(PROVIDER_KEYS);

// ══════════════════════════════════════════════════════════════
// Config load / persist
// ══════════════════════════════════════════════════════════════

export function configFilePath(agentDir = getAgentDir()): string {
  return join(agentDir, "pi-balance", "config.json");
}

export async function loadConfig(ctx: ExtensionContext, file = configFilePath()): Promise<BalanceConfig> {
  try {
    return normalizeConfig(JSON.parse(await readFile(file, "utf8")));
  } catch {
    // Older releases stored settings in the current Pi session. Migrate those
    // settings to the agent-wide file so they survive closing/reopening Pi.
  }
  const entries = ctx.sessionManager.getEntries();

  for (let index = entries.length - 1; index >= 0; index--) {
    const entry = entries[index];
    // Extension API appendEntry() persists custom_message entries (content), not
    // SessionEntry custom entries (data). Accept both shapes for compatibility.
    if ((entry.type !== "custom" && entry.type !== "custom_message") || entry.customType !== CONFIG_ENTRY_TYPE) continue;
    return normalizeConfig(entry.type === "custom" ? entry.data : entry.content);
  }

  return DEFAULT_CONFIG;
}

function normalizeConfig(value: unknown): BalanceConfig {
  const record = getRecord(value);
  const disabledProviders = Array.isArray(record?.disabledProviders)
    ? record.disabledProviders.filter(isProviderKey)
    : [];
  const disabledSub2ApiProviders = Array.isArray(record?.disabledSub2ApiProviders)
    ? record.disabledSub2ApiProviders.filter((provider): provider is string => typeof provider === "string")
    : [];

  return {
    disabledProviders: [...new Set(disabledProviders)],
    disabledSub2ApiProviders: [...new Set(disabledSub2ApiProviders)],
    codexAppServerFallback: record?.codexAppServerFallback !== false,
    newApiTokenDisplay: record?.newApiTokenDisplay === "always" || record?.newApiTokenDisplay === "hidden"
      ? record.newApiTokenDisplay
      : DEFAULT_CONFIG.newApiTokenDisplay,
    separator: validSeparator(record?.separator) ? record.separator : DEFAULT_CONFIG.separator,
    showSessionCost: record?.showSessionCost === true,
    showSubscriptionUsage: record?.showSubscriptionUsage === true,
    billing: Object.fromEntries(Object.entries(getRecord(record?.billing) ?? {}).flatMap(([id, value]) => {
      const item = getRecord(value);
      if (!item) return [];
      const settings: ProviderBilling = {
        multiplier: priceNumber(item.multiplier),
        usdRates: Object.fromEntries(Object.entries(getRecord(item.usdRates) ?? {}).flatMap(([unit, value]) => {
          const rate = priceNumber(value);
          return rate ? [[unit, rate]] : [];
        })),
        models: Object.fromEntries(Object.entries(getRecord(item.models) ?? {}).flatMap(([id, value]) => {
          const prices = parsePrices(value);
          return prices ? [[id, prices]] : [];
        })),
      };
      return [[id, settings]];
    })),
  };
}

export function validSeparator(value: unknown): value is string {
  return typeof value === "string" && value === value.trim() &&
    [...value].length >= 1 && [...value].length <= 12 && !/\p{C}|[\p{Zl}\p{Zp}]/u.test(value);
}

export function billingFor(config: BalanceConfig, provider: string): ProviderBilling {
  return Object.hasOwn(config.billing, provider) ? config.billing[provider] : {};
}

export async function persistConfig(pi: ExtensionAPI, config: BalanceConfig, file = configFilePath()): Promise<void> {
  await writeConfigFile(config, file);
  pi.appendEntry(CONFIG_ENTRY_TYPE, config);
}

async function writeConfigFile(config: BalanceConfig, file: string): Promise<void> {
  const dir = dirname(file);
  const temp = `${file}.${process.pid}.${Date.now()}.tmp`;
  await mkdir(dir, { recursive: true });
  await writeFile(temp, JSON.stringify(config, null, 2), { encoding: "utf8", mode: 0o600 });
  try {
    await rename(temp, file);
  } catch (error) {
    const { unlink } = await import("node:fs/promises");
    await unlink(temp).catch(() => {});
    throw error;
  }
}

// ══════════════════════════════════════════════════════════════
// Provider enable / disable
// ══════════════════════════════════════════════════════════════

export function findProvider(
  value: string | undefined,
  providers: readonly ProviderDefinition[],
): ProviderDefinition | undefined {
  const normalized = value?.trim().toLowerCase();
  if (!normalized) return undefined;

  return providers.find(
    (provider) =>
      provider.key === normalized ||
      provider.label.toLowerCase() === normalized ||
      provider.label.toLowerCase().startsWith(normalized),
  );
}

export function isProviderEnabled(config: BalanceConfig, provider: ProviderKey): boolean {
  return !config.disabledProviders.includes(provider);
}

export function setProviderEnabled(
  config: BalanceConfig,
  provider: ProviderKey,
  enabled: boolean,
): BalanceConfig {
  const disabledProviders = new Set(config.disabledProviders);
  if (enabled) {
    disabledProviders.delete(provider);
  } else {
    disabledProviders.add(provider);
  }
  return { ...config, disabledProviders: [...disabledProviders] };
}

export function isSub2ApiProviderEnabled(config: BalanceConfig, provider: string): boolean {
  return !config.disabledSub2ApiProviders.includes(provider);
}

export function setSub2ApiProviderEnabled(
  config: BalanceConfig,
  provider: string,
  enabled: boolean,
): BalanceConfig {
  const disabledSub2ApiProviders = new Set(config.disabledSub2ApiProviders);
  if (enabled) {
    disabledSub2ApiProviders.delete(provider);
  } else {
    disabledSub2ApiProviders.add(provider);
  }
  return { ...config, disabledSub2ApiProviders: [...disabledSub2ApiProviders] };
}

function isProviderKey(value: unknown): value is ProviderKey {
  return typeof value === "string" && PROVIDER_KEY_SET.has(value);
}
