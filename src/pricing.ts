import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import type { TokenPrices } from "./types.js";
import { getJson, getRecord } from "./utils.js";

export const MODELS_DEV_URL = "https://models.dev/api.json";
const DAY = 24 * 60 * 60 * 1000;
const RETRY = 15 * 60 * 1000;
const fields = ["input", "output", "cacheRead", "cacheWrite"] as const;

export function priceNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined;
}

export function parsePrices(value: unknown): TokenPrices | undefined {
  const record = getRecord(value);
  if (!record) return;
  const [input, output, cacheRead, cacheWrite] = fields.map((field) => priceNumber(record[field]));
  if (input === undefined || output === undefined || cacheRead === undefined || cacheWrite === undefined) return;
  return { input, output, cacheRead, cacheWrite };
}

type Rates = Partial<TokenPrices> & { cacheWrite1h?: number };
export type ModelRates = Rates & { tiers?: { threshold: number; rates: Rates }[] };

const makers = new Set([
  "openai", "anthropic", "google", "deepseek", "moonshotai", "moonshotai-cn", "minimax", "minimax-cn",
  "alibaba", "alibaba-cn", "zai", "zhipuai", "xai", "mistral", "cohere", "meta", "amazon-bedrock",
  "perplexity", "nvidia", "stepfun", "xiaomi", "upstage", "inception", "arcee",
]);
const aliases = new Map([
  ["openai-codex", "openai"], ["moonshot", "moonshotai"], ["kimi", "moonshotai"],
  ["deepseek-ai", "deepseek"],
  ["meta-llama", "meta"], ["qwen", "alibaba"], ["z-ai", "zai"], ["mistralai", "mistral"],
]);
const makerId = (id: string) => aliases.get(id) ?? id;
type Catalog = Record<string, unknown>;

function catalogRates(value: unknown): Rates {
  const raw = getRecord(value);
  return {
    input: priceNumber(raw?.input), output: priceNumber(raw?.output),
    cacheRead: priceNumber(raw?.cache_read), cacheWrite: priceNumber(raw?.cache_write),
    cacheWrite1h: priceNumber(raw?.cache_write_1h),
  };
}

function modelRates(value: unknown): ModelRates | undefined {
  const cost = getRecord(getRecord(value)?.cost);
  const base = catalogRates(cost);
  if (base.input === undefined || base.output === undefined) return;
  const tiers = (Array.isArray(cost?.tiers) ? cost.tiers : []).flatMap((item) => {
    const tier = getRecord(getRecord(item)?.tier);
    const threshold = priceNumber(tier?.size);
    return tier?.type === "context" && threshold !== undefined
      ? [{ threshold, rates: catalogRates(item) }] : [];
  });
  const legacy = cost?.context_over_200k;
  if (!tiers.length && getRecord(legacy)) {
    tiers.push({ threshold: 200_000, rates: catalogRates(legacy) });
  }
  return { ...base, tiers: tiers.sort((a, b) => b.threshold - a.threshold) };
}

export function findOriginalRates(catalog: Catalog, provider: string, model: string): ModelRates | undefined {
  const lookup = (maker: string, id: string) => {
    const models = getRecord(getRecord(catalog[maker])?.models);
    return modelRates(models && Object.hasOwn(models, id) ? models[id] : undefined);
  };
  const slash = model.indexOf("/");
  if (slash >= 0) {
    const maker = makerId(model.slice(0, slash));
    if (makers.has(maker)) return lookup(maker, model.slice(slash + 1)) ?? lookup(maker, model);
  }
  const maker = makerId(provider);
  if (makers.has(maker)) {
    const exact = lookup(maker, model);
    if (exact) return exact;
  }
  // Relays can reuse bare model IDs. Only infer a maker when the match is unique.
  const matches = [...makers].flatMap((id) => {
    const match = lookup(id, model);
    return match ? [match] : [];
  });
  return matches.length === 1 ? matches[0] : undefined;
}

export class PriceCatalog {
  private data: Catalog = {};
  private cachedAt = -Infinity;
  private nextAttempt = -Infinity;
  private pending?: Promise<boolean>;
  private loaded = false;

  constructor(private readonly file: string, private readonly now = Date.now) {}

  find(provider: string, model: string): ModelRates | undefined {
    return findOriginalRates(this.data, provider, model);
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
        const data = getRecord(cached?.data);
        const at = priceNumber(cached?.at);
        if (data && at !== undefined && at <= this.now()) {
          this.cachedAt = at;
          this.data = data;
          changed = true;
        }
      } catch { /* A missing or corrupt cache is recoverable. */ }
    }
    if (this.now() < this.cachedAt + DAY) {
      this.nextAttempt = this.cachedAt + DAY;
      return changed;
    }
    const data = getRecord(await getJson(MODELS_DEV_URL, { Accept: "application/json" }));
    const at = this.now();
    if (!getRecord(getRecord(data?.openai)?.models)) {
      this.nextAttempt = at + RETRY;
      return changed;
    }
    this.data = data!;
    this.cachedAt = at;
    this.nextAttempt = at + DAY;
    const temp = `${this.file}.${randomUUID()}.tmp`;
    try {
      await mkdir(dirname(this.file), { recursive: true });
      await writeFile(temp, JSON.stringify({ at, data }));
      await rename(temp, this.file);
    } catch {
      await rm(temp, { force: true }).catch(() => {});
    }
    return true;
  }
}
