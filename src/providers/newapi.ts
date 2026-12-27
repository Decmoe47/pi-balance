import { getAgentDir, type ExtensionContext } from "@earendil-works/pi-coding-agent";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { t } from "../i18n/index.js";
import { formatBalance, getJson, getRecord, normalizeBaseUrl, quotaSeparator } from "../utils.js";
import { billingBalance, getDisplay, getRoot, payload, quotaBalance } from "./apizn.js";
import type { BalanceProvider } from "./types.js";

export type Settings = { baseUrl?: string; apiKey?: string; accessToken?: string; userId?: string };

function fileFor(provider: string, baseUrl: string) {
  const id = createHash("sha256").update(JSON.stringify([provider, baseUrl])).digest("hex");
  return join(getAgentDir(), "pi-balance", id + ".json");
}

function readSettings(file: string): Settings {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return {};
    throw error;
  }
}

function validUrl(value: string) {
  if (!URL.canParse(value)) return false;
  const url = new URL(value);
  return !url.username && !url.password && !url.search && !url.hash &&
    (url.protocol === "https:" || (url.protocol === "http:" &&
      ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)));
}

export async function configureNewApi(ctx: ExtensionContext) {
  const model = ctx.model;
  const base = normalizeBaseUrl(model?.baseUrl);
  if (!model || !base) return false;
  const file = fileFor(model.provider, base);
  let settings = readSettings(file);
  const fields = ["baseUrl", "apiKey", "accessToken", "userId"] as const;
  let changed = false;
  while (true) {
    const labels = ["Base URL", "API Key", t("newapi_access"), t("newapi_user")]
      .map((label, i) => label + (settings[fields[i]] ? " ✓" : ""));
    const choice = await ctx.ui.select("NewAPI · " + model.provider + " · " + (settings.baseUrl ?? base),
      [...labels, t("newapi_clear"), t("menu_back")]);
    if (!choice || choice === t("menu_back")) break;
    if (choice === t("newapi_clear")) settings = {};
    else {
      const field = fields[labels.indexOf(choice)];
      if (!field) break;
      const value = (await ctx.ui.input(choice))?.trim();
      if (value === undefined) continue;
      if (value && ((field === "baseUrl" && !validUrl(value)) ||
          (field === "userId" && !/^[1-9]\d*$/.test(value)))) {
        ctx.ui.notify(t("newapi_invalid"), "error");
        continue;
      }
      // A new destination must never inherit secrets from the previous site.
      if (field === "baseUrl" && (normalizeBaseUrl(value) ?? base) !== (settings.baseUrl ?? base)) {
        settings = {};
      }
      if (value) settings[field] = field === "baseUrl" ? normalizeBaseUrl(value) : value;
      else delete settings[field];
    }
    await mkdir(dirname(file), { recursive: true, mode: 0o700 });
    await writeFile(file, JSON.stringify(settings), { mode: 0o600 });
    changed = true;
  }
  return changed;
}

export const newApiProvider: BalanceProvider = {
  key: "newapi",
  definition: { key: "newapi", label: "NewAPI", description: "NewAPI", enabledByDefault: true },
  shouldTry: () => true,
  getSupport(ctx) {
    return { provider: this.definition, configured: !!ctx.model, enabled: true, details: [t("newapi_settings")] };
  },
  getExtraMenuActions() {
    const modes = ["auto", "always", "hidden"] as const;
    return [{
      id: "token-display",
      getLabel: ({ newApiTokenDisplay }) =>
        `  ${t("newapi_token_display")}: ${t(`newapi_token_${newApiTokenDisplay}`)}`,
      onToggle: (config) => ({
        ...config,
        newApiTokenDisplay: modes[(modes.indexOf(config.newApiTokenDisplay) + 1) % modes.length],
      }),
    }];
  },
  async fetchBalance({ baseUrl, headers, config, newApi = {} }, signal) {
    const target = newApi.baseUrl ?? baseUrl;
    if (newApi.baseUrl && !validUrl(target)) return;
    const root = getRoot(target);
    const header = (name: string) => Object.entries(headers).find(([key]) => key.toLowerCase() === name)?.[1];
    const apiKey = header("x-api-key");
    const auth = header("authorization") ?? (apiKey ? "Bearer " + apiKey : undefined);
    const bearer = newApi.apiKey ? "Bearer " + newApi.apiKey :
      new URL(target).origin === new URL(baseUrl).origin ? auth : undefined;
    if (!bearer && !newApi.accessToken) return;
    const [status, usage, self] = await Promise.all([
      getJson(root + "/api/status", { Accept: "application/json" }, signal),
      bearer && getJson(root + "/api/usage/token/", { Authorization: bearer }, signal),
      newApi.accessToken && getJson(root + "/api/user/self", {
        Authorization: "Bearer " + newApi.accessToken,
        ...(newApi.userId ? { "New-Api-User": newApi.userId } : {}),
      }, signal),
    ]);
    const token = payload(usage);
    const site = payload(status);
    const display = getDisplay(status) ?? (site?.quota_per_unit && !site.quota_display_type &&
      site.display_in_currency !== false ? getDisplay({ data: { ...site, quota_display_type: "USD" } }) : undefined)
      ?? { unit: "pt ", quotaPerUnit: 1, rate: 1 };
    let account = quotaBalance(payload(self)?.quota ?? getRecord(token?.user_quota)?.total_available, display);
    // Only use billing when the site explicitly reports account-level statistics.
    if (!account && token && bearer && !newApi.accessToken && site?.display_token_stat_enabled === false &&
        (display.unit === "$" || display.unit === "¥")) {
      account = await billingBalance(root, { Authorization: bearer }, display.unit, true, signal);
    }
    const unlimited = token?.unlimited_quota === true;
    const remaining = unlimited ? undefined : quotaBalance(token?.total_available ?? token?.remain_quota, display);
    if (!account && !remaining && !unlimited) return;

    const parts = [];
    if (account) parts.push(formatBalance(account));
    if (config.newApiTokenDisplay !== "hidden" && remaining) {
      parts.push("Token " + formatBalance(remaining));
    } else if (config.newApiTokenDisplay === "always" && unlimited) {
      parts.push("Token Unlimited");
    }
    // A recognized NewAPI response may have no visible quota in this mode.
    return {
      detail: parts.length ? parts.join(quotaSeparator(config)) : undefined,
      unit: display.unit,
      usdRate: display.unit === "pt " || display.unit === "tokens " ? undefined : display.rate,
    };
  },
};

export function querySettings(provider: string, base: string) {
  return readSettings(fileFor(provider, base));
}
