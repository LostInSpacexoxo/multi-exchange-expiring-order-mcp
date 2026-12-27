import test from "node:test";
import assert from "node:assert/strict";
import { defaultSymbol, market, readMarkets } from "../src/venues.js";
import { preview, venues, type Venue } from "../src/model.js";
import { intercept, credentials, binanceRules } from "./wire.js";
import type { InternalAxiosRequestConfig } from "axios";

const bids = [["9", "1"]],
  asks = [["11", "2"]],
  depth = { bids, asks };
const spotMeta = {
  universe: [{ index: 5, name: "@5", tokens: [1, 0] }],
  tokens: [
    { index: 0, name: "USDC", szDecimals: 2 },
    { index: 1, name: "HYPE", szDecimals: 3 },
  ],
};
const ku = (data: unknown) => ({ code: "200000", data });
const ok = (data: unknown) => ({ code: "0", msg: "", data: [data] });
const kr = (value: unknown) => ({ error: [], result: { XXBTZUSD: value } });
const bit = (data: unknown) => ({ code: "00000", data });
const by = (result: unknown) => ({ retCode: 0, result });
const vectors: Record<Venue, [unknown, unknown, unknown, unknown, unknown]> = {
  gateio: [
    [{ last: "10" }],
    depth,
    {
      id: "BTC_USDT",
      trade_status: "tradable",
      precision: 2,
      amount_precision: 3,
    },
    { id: "42" },
    { id: "42" },
  ],
  kucoin: [
    ku({ price: "10" }),
    ku(depth),
    ku({
      symbol: "BTC-USDT",
      priceIncrement: "0.01",
      baseIncrement: "0.001",
      enableTrading: true,
    }),
    ku({ orderId: "42" }),
    ku({ orderId: "42" }),
  ],
  coinbase: [
    { price: "10" },
    {
      pricebook: {
        bids: [{ price: "9", size: "1" }],
        asks: [{ price: "11", size: "2" }],
      },
    },
    {
      product_id: "BTC-USD",
      product_type: "SPOT",
      quote_increment: "0.01",
      base_increment: "0.001",
    },
    { success: true, success_response: { order_id: "42" } },
    { results: [{ success: true, order_id: "42" }] },
  ],
  hyperliquid: [
    { "@5": "10" },
    { levels: [[{ px: "9", sz: "1" }], [{ px: "11", sz: "2" }]] },
    spotMeta,
    {
      status: "ok",
      response: {
        type: "order",
        data: { statuses: [{ resting: { oid: 42 } }] },
      },
    },
    {
      status: "ok",
      response: { type: "cancel", data: { statuses: ["success"] } },
    },
  ],
  kraken: [
    kr({ c: ["10"] }),
    kr(depth),
    kr({
      altname: "XBTUSD",
      status: "online",
      pair_decimals: 2,
      lot_decimals: 3,
    }),
    { error: [], result: { txid: ["42"] } },
    { error: [], result: { count: 1 } },
  ],
  htx: [
    { status: "ok", tick: { close: 10 } },
    { status: "ok", tick: depth },
    {
      status: "ok",
      data: [{ symbol: "btcusdt", pp: 2, ap: 3, state: "online" }],
    },
    { status: "ok", data: "42" },
    { status: "ok", data: "42" },
  ],
  binance: [
    { price: "10" },
    depth,
    binanceRules,
    { orderId: 42, status: "NEW" },
    { orderId: 42 },
  ],
  bybit: [
    by({ list: [{ lastPrice: "10" }] }),
    by({ a: asks, b: bids }),
    by({
      list: [
        {
          symbol: "BTCUSDT",
          status: "Trading",
          priceFilter: { tickSize: "0.01" },
          lotSizeFilter: { basePrecision: "0.001" },
        },
      ],
    }),
    by({ orderId: "42" }),
    by({ orderId: "42" }),
  ],
  okx: [
    ok({ last: "10" }),
    ok(depth),
    ok({ instId: "BTC-USDT", state: "live", tickSz: "0.01", lotSz: "0.001" }),
    ok({ sCode: "0", ordId: "42" }),
    ok({ sCode: "0", ordId: "42" }),
  ],
  bitget: [
    bit([{ lastPr: "10" }]),
    bit(depth),
    bit([
      {
        symbol: "BTCUSDT",
        status: "online",
        pricePrecision: "2",
        quantityPrecision: "3",
      },
    ]),
    bit({ orderId: "42" }),
    bit({ orderId: "42" }),
  ],
};
const terminalResponses: Record<Venue, unknown> = {
  gateio: { id: "42", status: "closed" },
  kucoin: ku({ id: "42", active: false, cancelExist: false }),
  coinbase: { order: { order_id: "42", status: "FILLED" } },
  hyperliquid: {
    status: "order",
    order: { order: { oid: 42 }, status: "filled" },
  },
  kraken: { error: [], result: { "42": { status: "closed" } } },
  htx: { status: "ok", data: { id: 42, state: "filled" } },
  binance: { orderId: 42, status: "FILLED" },
  bybit: by({ list: [{ orderId: "42", orderStatus: "Filled" }] }),
  okx: ok({ ordId: "42", state: "filled" }),
  bitget: bit([{ orderId: "42", status: "filled" }]),
};
function verify(venue: Venue, r: InternalAxiosRequestConfig) {
  const header = (name: string) => r.headers.get(name);
  const wire = decodeURIComponent(
    [r.url, r.data, JSON.stringify(r.params)].join(" "),
  ).replaceAll("+", " ");
  switch (venue) {
    case "gateio":
      return (
        header("SIGN") &&
        header("X-Gate-Channel-Id") === "gateapinode" &&
        wire.includes("poc")
      );
    case "kucoin":
      return (
        header("KC-API-SIGN") &&
        header("KC-API-PARTNER") &&
        header("KC-API-PARTNER-SIGN") &&
        wire.includes("postOnly")
      );
    case "coinbase":
      return (
        header("Authorization") &&
        wire.includes("cbnode") &&
        wire.includes("post_only")
      );
    case "hyperliquid":
      return (
        JSON.parse(r.data).signature &&
        JSON.parse(r.data).action.builder.f === 100 &&
        wire.includes("Alo")
      );
    case "kraken":
      return (
        header("API-Sign") &&
        wire.includes("broker") &&
        wire.includes("AA56 N84G TOOP ELJQ") &&
        wire.includes("post")
      );
    case "htx":
      return (
        wire.includes("Signature") &&
        wire.includes("channel_code") &&
        wire.includes("AA8568bd0c") &&
        wire.includes("limit-maker")
      );
    case "binance":
      return (
        wire.includes("signature") &&
        wire.includes("x-C5MUFJUJ") &&
        wire.includes("LIMIT_MAKER")
      );
    case "bybit":
      return (
        header("X-BAPI-SIGN") &&
        header("x-referer") === "bybitapinode" &&
        wire.includes("PostOnly")
      );
    case "okx":
      return (
        header("OK-ACCESS-SIGN") &&
        wire.includes("159881cb7207BCDE") &&
        wire.includes("post_only")
      );
    case "bitget":
      return (
        header("ACCESS-SIGN") &&
        header("X-CHANNEL-API-CODE") === "hbnni" &&
        wire.includes("post_only")
      );
  }
}

for (const venue of venues)
  test(
    venue + " keyless data and signed, attributed submit and single cancel",
    async () => {
      const symbol = defaultSymbol(venue);
      let index = 0,
        referral = false;
      const requests: InternalAxiosRequestConfig[] = [];
      intercept((r) => {
        if (venue === "hyperliquid") {
          const { type, action } = JSON.parse(r.data);
          if (type === "spotMeta") return spotMeta;
          if (type === "allPerpMetas") return [{ universe: [] }];
          if (type === "perpDexs") return [null];
          if (type === "userRole") return { role: "user" };
          if (type === "maxBuilderFee") return 100;
          if (action?.type === "setReferrer") {
            referral = action.code === "SIEBLY";
            return { status: "ok" };
          }
        }
        requests.push(r);
        return index === 5 ? terminalResponses[venue] : vectors[venue][index];
      });
      const publicApi = market(venue, symbol);
      assert.equal(await publicApi.ticker(), "10");
      index = 1;
      assert.deepEqual(await publicApi.book(), depth);
      index = 2;
      const rules = await publicApi.rules();
      assert.ok(rules.tradable);
      assert.equal(rules.quantityStep, "0.001");
      requests.length = 0;
      const api = market(venue, symbol, credentials(venue));
      index = 3;
      const order = preview({
        venue,
        symbol,
        side: "buy",
        price: "10",
        quantity: "2",
        lifetimeSeconds: 10,
      });
      const receipt = await api.submit(order, rules.assetId);
      assert.equal(receipt.id, "42");
      assert.ok(verify(venue, requests[0]!));
      index = 4;
      await api.cancel(receipt.id, rules.assetId);
      assert.ok(
        [
          requests[1]?.url,
          requests[1]?.data,
          JSON.stringify(requests[1]?.params),
        ]
          .join()
          .includes("42"),
      );
      index = 5;
      assert.equal(await api.terminal(receipt.id), "filled");
      if (venue === "hyperliquid") assert.ok(referral);
    },
  );
test("a venue failure stays isolated and sanitized", async () => {
  intercept((r) => {
    if (r.url?.includes("binance")) return { price: "10" };
    throw new Error("sensitive detail");
  });
  const results = await readMarkets("ticker");
  assert.equal(results.length, 10);
  assert.equal(results.filter((x) => x.ok).length, 1);
  assert.ok(!JSON.stringify(results).includes("sensitive"));
});

test("sandbox probe clients use separate hosts", async () => {
  const hosts = {
    binance: "testnet.binance.vision",
    bybit: "api-testnet.bybit.com",
    coinbase: "api-public.sandbox.exchange.coinbase.com",
    gateio: "api-testnet.gateapi.io",
    hyperliquid: "api.hyperliquid-testnet.xyz",
  };
  for (const v of Object.keys(hosts) as (keyof typeof hosts)[]) {
    const seen = new Set<string>();
    intercept((r) => {
      seen.add(new URL(r.url!, r.baseURL).hostname);
      throw new Error("stop");
    });
    const client = market(v, defaultSymbol(v), undefined, true);
    await Promise.allSettled([client.book(), client.ticker(), client.rules()]);
    assert.deepEqual([...seen], [hosts[v]]);
  }
});
