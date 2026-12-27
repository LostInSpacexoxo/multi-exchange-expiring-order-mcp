import test from "node:test";
import assert from "node:assert/strict";
import { preview } from "../src/model.js";

const input = {
  venue: "binance",
  symbol: "BTC/USDT",
  side: "buy",
  price: "100000",
  quantity: "0.001",
  lifetimeSeconds: 60,
} as const;
test("preview is local, exact, and defaults to post-only", () => {
  assert.equal(preview(input).notional, "100");
  assert.equal(preview(input).postOnly, true);
  assert.equal(
    preview({ ...input, price: "0.100", quantity: "0.2" }).notional,
    "0.02",
  );
  assert.throws(
    () => preview({ ...input, quantity: "0.001000000000000001" }),
    /100/,
  );
});
test("invalid amounts, markets and lifetimes fail closed", () => {
  for (const price of ["-2", "0", "NaN", "0.000", "1e-5", "Infinity", " 1"])
    assert.throws(() => preview({ ...input, price }));
  for (const lifetimeSeconds of [0, -1, 0.3, Infinity, Number.MAX_SAFE_INTEGER])
    assert.throws(() => preview({ ...input, lifetimeSeconds }));
  for (const symbol of ["BTC/EUR", "BTCUSDT", "BTC/USDT?", "BTC/USDT/USDC"])
    assert.throws(() => preview({ ...input, symbol }));
});
