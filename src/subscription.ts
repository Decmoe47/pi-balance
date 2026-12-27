import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import type { SubscriptionReport } from "./types.js";
import { clampPercent, getRecord } from "./utils.js";
import { priceNumber } from "./pricing.js";

export const SUBSCRIPTION_ENTRY = "pi-balance-subscription";

type Baseline = { start: number; last: number; since: number; reset?: number; approximate?: boolean };
type State = {
  session: string;
  provider: string;
  kind: "moonshot" | "codex";
  account: string;
  windows: Record<string, Baseline>;
};

export const subscriptionWindowKey = (limit: string, slot: string, minutes: number) =>
  JSON.stringify([limit, slot, minutes]);

export class SubscriptionTracker {
  private state?: State;
  constructor(private readonly pi: ExtensionAPI) {}

  restore(ctx: ExtensionContext) {
    this.state = undefined;
    const entry = ctx.sessionManager.getEntries().slice().reverse().find(
      (entry) => (entry.type === "custom" || entry.type === "custom_message") && entry.customType === SUBSCRIPTION_ENTRY);
    if (!entry || (entry.type !== "custom" && entry.type !== "custom_message")) return;
    const data = getRecord(entry.type === "custom" ? entry.data : entry.content);
    if (!data) return;
    if (!data || typeof data.session !== "string" || data.session !== ctx.sessionManager.getSessionId() ||
        typeof data.provider !== "string" || typeof data.account !== "string" ||
        (data.kind !== "codex" && data.kind !== "moonshot")) return;
    const windows = Object.fromEntries(Object.entries(getRecord(data.windows) ?? {}).flatMap(([key, raw]) => {
      const window = getRecord(raw);
      const start = priceNumber(window?.start);
      const last = priceNumber(window?.last);
      const since = priceNumber(window?.since);
      if (start === undefined || last === undefined || since === undefined || start > last || last > 100) return [];
      return [[key, { start, last, since, reset: priceNumber(window?.reset), approximate: window?.approximate === true }]];
    }));
    this.state = { session: data.session, provider: data.provider, kind: data.kind, account: data.account, windows };
  }

  clear() {
    if (!this.state) return;
    this.state = undefined;
    this.pi.appendEntry(SUBSCRIPTION_ENTRY, null);
  }

  select(provider: string | undefined, enabled: boolean, isEnabled: (kind: State["kind"]) => boolean) {
    if (!enabled || this.state?.provider !== provider ||
      (this.state && !isEnabled(this.state.kind))) this.clear();
  }

  observe(ctx: ExtensionContext, provider: string, report: SubscriptionReport): ReadonlyMap<string, number> {
    const deltas = new Map<string, number>();
    const { accountKey, capturedAt } = report;
    if (!accountKey) { this.clear(); return deltas; }
    const session = ctx.sessionManager.getSessionId();
    const kind = report.source === "kimi" ? "moonshot" : "codex";
    const account = JSON.stringify([accountKey, report.planType]);
    const old = this.state;
    const same = old?.session === session && old.provider === provider && old.kind === kind && old.account === account;
    const windows = same ? { ...old.windows } : {};
    let changed = !same;
    for (const limit of report.snapshots) {
      for (const slot of ["primary", "secondary"] as const) {
        const window = limit[slot];
        if (!window) continue;
        const minutes = window.windowMinutes || (slot === "primary" ? 300 : 10080);
        const key = subscriptionWindowKey(limit.limitId, slot, minutes);
        const prior = windows[key];
        const used = clampPercent(window.usedPercent);
        const reset = window.resetsAt;
        const tolerance = prior?.approximate || window.approximateReset ? 5 : 0;
        const newPeriod = !prior || used < prior.last || (prior.reset === undefined
          ? reset !== undefined || capturedAt >= prior.since + minutes * 60_000
          : reset === undefined || capturedAt >= prior.reset * 1000 || Math.abs(prior.reset - reset) > tolerance);
        if (newPeriod) {
          windows[key] = { start: used, last: used, since: capturedAt, reset, approximate: window.approximateReset };
          changed = true;
        } else if (prior.last !== used) {
          windows[key] = { ...prior, last: used };
          changed = true;
        }
        deltas.set(key, Math.round((used - windows[key].start) * 100) / 100);
      }
    }
    if (changed) {
      this.state = { session, provider, kind, account, windows };
      this.pi.appendEntry(SUBSCRIPTION_ENTRY, this.state);
    }
    return deltas;
  }
}
