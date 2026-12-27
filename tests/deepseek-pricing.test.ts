import assert from "node:assert/strict";
import test from "node:test";
import type { Api, AssistantMessage, Model } from "@earendil-works/pi-ai";
import { isDeepSeekPeak } from "../src/deepseek-pricing.ts";
import { findOriginalRates } from "../src/pricing.ts";
import { estimateMessage } from "../src/session-cost.ts";
import { DEFAULT_CONFIG } from "../src/types.ts";

const catalogData = {
  deepseek: {
    models: {
      "deepseek-flash": { cost: { input: 0.15, output: 0.6, cache_read: 0.003, cache_write: 0 } },
    },
  },
};
const catalog = { find: (provider: string, model: string) => findOriginalRates(catalogData, provider, model) };
const zeroCost = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 };

function assistant(timestamp: number, provider = "deepseek", model = "deepseek-flash"): AssistantMessage {
  return {
    role: "assistant", provider, model, api: "openai-completions", content: [],
    stopReason: "stop", timestamp,
    usage: { input: 1_000_000, output: 0, cacheWrite: 0, cacheRead: 0, totalTokens: 1_000_000, cost: zeroCost },
  };
}

function beijing(year: number, month: number, day: number, hour: number, minute = 0): number {
  return Date.UTC(year, month - 1, day, hour - 8, minute);
}

test("DeepSeek peak windows use Beijing time and off-peak is half price", () => {
  // 2026-12-21 is a Monday.
  assert.equal(isDeepSeekPeak(beijing(2026, 12, 21, 8, 59)), false);
  assert.equal(isDeepSeekPeak(beijing(2026, 12, 21, 9)), true);
  assert.equal(isDeepSeekPeak(beijing(2026, 12, 21, 11, 59)), true);
  assert.equal(isDeepSeekPeak(beijing(2026, 12, 21, 12)), false);
  assert.equal(isDeepSeekPeak(beijing(2026, 12, 21, 13, 59)), false);
  assert.equal(isDeepSeekPeak(beijing(2026, 12, 21, 14)), true);
  assert.equal(isDeepSeekPeak(beijing(2026, 12, 21, 17, 59)), true);
  assert.equal(isDeepSeekPeak(beijing(2026, 12, 21, 18)), false);

  // Weekend and Chinese statutory holidays are off-peak all day.
  assert.equal(isDeepSeekPeak(beijing(2027, 1, 1, 10)), false);
  assert.equal(isDeepSeekPeak(beijing(2027, 2, 8, 10)), false);
  assert.equal(isDeepSeekPeak(beijing(2027, 2, 14, 10)), false);

  assert.equal(estimateMessage(assistant(beijing(2026, 12, 21, 10)), DEFAULT_CONFIG, catalog), 0.3);
  assert.equal(estimateMessage(assistant(beijing(2026, 12, 21, 12)), DEFAULT_CONFIG, catalog), 0.15);
  assert.equal(estimateMessage(assistant(beijing(2026, 12, 26, 10)), DEFAULT_CONFIG, catalog), 0.15);
  assert.equal(estimateMessage(assistant(beijing(2027, 1, 1, 10)), DEFAULT_CONFIG, catalog), 0.15);
});

test("only direct DeepSeek calls get automatic peak pricing; overrides stay exact", () => {
  const peak = beijing(2026, 12, 21, 10);
  assert.equal(estimateMessage(assistant(peak, "relay"), DEFAULT_CONFIG, catalog), 0.15);
  const override = {
    ...DEFAULT_CONFIG,
    billing: { deepseek: { models: { "deepseek-flash": { input: 1, output: 2, cacheRead: 0.1, cacheWrite: 0 } } } },
  };
  assert.equal(estimateMessage(assistant(peak), override, catalog), 1);

  // Pi model pricing also uses the off-peak base rate.
  const piModel = { cost: { input: 1, output: 2, cacheRead: 0, cacheWrite: 0 } } as Model<Api>;
  assert.equal(estimateMessage(assistant(peak, "deepseek", "unknown-model"), DEFAULT_CONFIG, catalog, piModel), 2);
});
