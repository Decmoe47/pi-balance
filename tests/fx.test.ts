import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { ExchangeRates, FX_URL, currencyCode } from "../src/fx.ts";

test("currency codes map to ISO codes", () => {
  assert.equal(currencyCode("$"), "USD");
  assert.equal(currencyCode("¥"), "CNY");
  assert.equal(currencyCode(" eur "), "EUR");
});

test("exchange rates fetch once, cache to disk, and fall back to stale data on outage", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "pi-balance-fx-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, "fx-rates.json");
  let now = 1_000;
  let requests = 0;
  let fail = false;
  t.mock.method(globalThis, "fetch", async (input: unknown) => {
    assert.equal(String(input), FX_URL);
    requests++;
    if (fail) return new Response(null, { status: 503 });
    return Response.json({ result: "success", rates: { USD: 1, CNY: 7.2 } });
  });

  const rates = new ExchangeRates(file, () => now);
  assert.equal(await rates.refresh(), true);
  assert.equal(rates.rate("CNY"), 7.2);
  assert.equal(rates.rate("USD"), 1);
  assert.equal(requests, 1);

  // A fresh instance loads the disk cache without a network request.
  const reloaded = new ExchangeRates(file, () => now);
  assert.equal(await reloaded.refresh(), true);
  assert.equal(reloaded.rate("CNY"), 7.2);
  assert.equal(requests, 1);

  // Another instance refreshes after the cache expires and keeps stale data on failure.
  now += 13 * 60 * 60 * 1000;
  fail = true;
  const stale = new ExchangeRates(file, () => now);
  assert.equal(await stale.refresh(), true);
  assert.equal(stale.rate("CNY"), 7.2);
  assert.equal(requests, 2);
});
