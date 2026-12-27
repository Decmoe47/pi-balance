import type { Api, Model } from "@earendil-works/pi-ai";

// ── Balance result ───────────────────────────────────────────
export type BalanceResult = (
  | { amount: number; unit: string }
  | { detail: string | undefined }
  | { text: string }
  | { subscription: SubscriptionReport }
) & { unit?: string; usdRate?: number };

// ── Fetch context passed to every provider ───────────────────
export type FetchContext = {
  model: Model<Api>;
  baseUrl: string;
  headers: Record<string, string>;
  config: BalanceConfig;
  newApi?: import("./providers/newapi.js").Settings;
  registry?: import("@earendil-works/pi-coding-agent").ExtensionContext["modelRegistry"];
};

// ── Provider keys ───────────────────────────────────────────
export const PROVIDER_KEYS = [
  "apizn",
  "deepseek",
  "sub2api",
  "codex",
  "moonshot",
  "openrouter",
  "newapi",
] as const;

export type ProviderKey = (typeof PROVIDER_KEYS)[number];

// ── Provider metadata ───────────────────────────────────────
export type ProviderDefinition = {
  key: ProviderKey;
  label: string;
  description: string;
  enabledByDefault: boolean;
};

// ── Config persisted across sessions ────────────────────────
export type BalanceConfig = {
  disabledProviders: ProviderKey[];
  disabledSub2ApiProviders: string[];
  codexAppServerFallback: boolean;
  newApiTokenDisplay: "auto" | "always" | "hidden";
  separator: string;
  showSessionCost: boolean;
  showSubscriptionUsage: boolean;
  billing: Record<string, ProviderBilling>;
};

export type TokenPrices = { input: number; output: number; cacheRead: number; cacheWrite: number };
export type ProviderBilling = {
  multiplier?: number;
  usdRates?: Record<string, number>;
  models?: Record<string, TokenPrices>;
};

// ── Support status visible in the menu ──────────────────────
export type ProviderSupport = {
  provider: ProviderDefinition;
  configured: boolean;
  enabled: boolean;
  details: string[];
};

// ── Constants ───────────────────────────────────────────────
export const STATUS_KEY = "provider-balance";
export const REQUEST_TIMEOUT_MS = 8000;
export const REFRESH_INTERVAL_MS = 60 * 1000;
export const CONFIG_ENTRY_TYPE = "pi-balance-config";

export const DEFAULT_CONFIG: BalanceConfig = {
  disabledProviders: [],
  disabledSub2ApiProviders: [],
  codexAppServerFallback: true,
  newApiTokenDisplay: "auto",
  separator: "·",
  showSessionCost: false,
  showSubscriptionUsage: false,
  billing: {},
};

export const CODEX_PROVIDER_ID = "openai-codex";
export const CODEX_USAGE_URL = "https://chatgpt.com/backend-api/wham/usage";
export const CODEX_APP_SERVER_TIMEOUT_MS = 15000;
export const MAX_ERROR_BODY_CHARS = 600;
export const JWT_CLAIM_PATH = "https://api.openai.com/auth";
export const SUB2API_PROBE_CACHE_TTL_MS = 60 * 1000;

// ── Codex-specific types ────────────────────────────────────
type SubscriptionWindows = {
  capturedAt: number;
  planType?: string;
  accountKey?: string;
  snapshots: NormalizedRateLimitSnapshot[];
};

export type CodexUsageReport = SubscriptionWindows & { source: "pi-auth" | "codex-app-server" };
export type KimiUsageReport = SubscriptionWindows & { source: "kimi"; boosterLeft?: number };
export type SubscriptionReport = CodexUsageReport | KimiUsageReport;

export type NormalizedRateLimitSnapshot = {
  limitId: string;
  limitName?: string;
  primary?: NormalizedRateLimitWindow;
  secondary?: NormalizedRateLimitWindow;
  credits?: NormalizedCredits;
};

export type NormalizedRateLimitWindow = {
  usedPercent: number;
  windowMinutes?: number;
  resetsAt?: number;
  approximateReset?: boolean;
};

export type NormalizedCredits = {
  hasCredits: boolean;
  unlimited: boolean;
  balance?: string;
};

export type PendingRpc = {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
};

export type RpcResponse = {
  id?: unknown;
  result?: unknown;
  error?: { message?: unknown };
};
