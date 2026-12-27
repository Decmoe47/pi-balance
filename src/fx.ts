import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { priceNumber } from "./pricing.js";
import { getJson, getRecord } from "./utils.js";

export const FX_URL = "https://open.er-api.com/v6/latest/USD";
const REFRESH = 12 * 60 * 60 * 1000;
const RETRY = 15 * 60 * 1000;

export function currencyCode(unit: string): string {
  const currency = unit.trim();
  return currency === "$" ? "USD" : currency === "¥" ? "CNY" : currency.toUpperCase();
}

function parseRates(value: unknown): Record<string, number> | undefined {
  const record = getRecord(value);
  if (!record) return;
  const rates: Record<string, number> = {};
  for (const [code, raw] of Object.entries(record)) {
    const rate = priceNumber(raw);
    if (rate !== undefined && rate > 0) rates[code.toUpperCase()] = rate;
  }
  return Object.keys(rates).length ? rates : undefined;
}

export class ExchangeRates {
  private data: Record<string, number> = {};
  private cachedAt = -Infinity;
  private nextAttempt = -Infinity;
  private pending?: Promise<boolean>;
  private loaded = false;

  constructor(private readonly file: string, private readonly now = Date.now) {}

  rate(currency: string): number | undefined {
    const code = currency.toUpperCase();
    return code === "USD" ? 1 : priceNumber(this.data[code]);
  }

  refresh(): Promise<boolean> | undefined {
    if (this.pending) return this.pending;
    if (this.now() < this.nextAttempt) return;
    this.pending = this.update().finally(() => { this.pending = undefined; });
    return this.pending;
  }

  private async update(): Promise<boolean> {
    let changed = false;
    if (!this.loaded) {
      this.loaded = true;
      try {
        const cached = getRecord(JSON.parse(await readFile(this.file, "utf8")));
        const rates = parseRates(cached?.rates);
        const at = priceNumber(cached?.at);
        if (rates && at !== undefined && at <= this.now()) {
          this.data = rates;
          this.cachedAt = at;
          changed = true;
        }
      } catch { /* A missing or corrupt cache is recoverable. */ }
    }
    if (this.now() < this.cachedAt + REFRESH) {
      this.nextAttempt = this.cachedAt + REFRESH;
      return changed;
    }
    const payload = getRecord(await getJson(FX_URL, { Accept: "application/json" }));
    const at = this.now();
    const rates = payload?.result === "success" ? parseRates(payload.rates) : undefined;
    if (!rates) {
      this.nextAttempt = at + RETRY;
      return changed;
    }
    this.data = rates;
    this.cachedAt = at;
    this.nextAttempt = at + REFRESH;
    const temp = `${this.file}.${randomUUID()}.tmp`;
    try {
      await mkdir(dirname(this.file), { recursive: true });
      await writeFile(temp, JSON.stringify({ at, rates }));
      await rename(temp, this.file);
    } catch {
      await rm(temp, { force: true }).catch(() => {});
    }
    return true;
  }
}
