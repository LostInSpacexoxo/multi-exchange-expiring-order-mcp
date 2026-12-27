import { RestClient as Gate } from "gateio-api";
import { SpotClient as Kucoin } from "kucoin-api";
import { CBAdvancedTradeClient, CBExchangeClient } from "coinbase-api";
import { RestClient as Hyperliquid } from "@siebly/hyperliquid-api";
import { SpotClient as Kraken } from "@siebly/kraken-api";
import { SpotClient as Htx } from "@siebly/htx-api";
import { MainClient } from "binance";
import { RestClientV5 } from "bybit-api";
import { RestClient as Okx } from "okx-api";
import { RestClientV2 } from "bitget-api";
import {
  check,
  Money,
  symbolSchema,
  venueSchema,
  venues,
  type Plan,
  type Rules,
  type Venue,
} from "./model.js";

export interface Credentials {
  key: string;
  secret: string;
  pass?: string;
  account?: string;
}
export interface Book {
  bids: [string, string][];
  asks: [string, string][];
}
export interface Receipt {
  id: string;
  filled?: boolean;
}
type Terminal = "filled" | "cancelled";
function terminal(state: string): Terminal {
  const status = state.toLowerCase();
  if (status === "filled" || status === "closed") return "filled";
  check(
    [
      "cancelled",
      "canceled",
      "expired",
      "expired_in_match",
      "partiallyfilledcanceled",
      "partial-canceled",
      "rejected",
      "failed",
    ].includes(status),
  );
  return "cancelled";
}
export interface Market {
  terminal(id: string): Promise<Terminal>;
  asynchronousCancel?: boolean;
  ticker(): Promise<string>;
  book(): Promise<Book>;
  rules(): Promise<Rules>;
  submit(order: Plan, assetId?: number): Promise<Receipt>;
  cancel(id: string, assetId?: number): Promise<void>;
}

function decimal(n: unknown) {
  check(typeof n === "string" || typeof n === "number");
  const x = new Money(n);
  check(x.isFinite() && x.gt(0));
  return x.toFixed();
}
function step(n: unknown) {
  const digits = Number(n);
  check(n !== null && Number.isInteger(digits) && digits >= 0 && digits <= 18);
  return new Money(10).pow(-digits).toFixed();
}
function first<T>(rows: T[]): T {
  const item = rows[0];
  check(item !== undefined);
  return item;
}
function book({ bids, asks }: { bids: unknown[][]; asks: unknown[][] }): Book {
  const side = (rows: unknown[][]) =>
    rows
      .slice(0, 20)
      .map(([p, q]): [string, string] => [decimal(p), decimal(q)]);
  check(bids.length && asks.length);
  return { bids: side(bids), asks: side(asks) };
}
function receipt(id: unknown, filled = false): Receipt {
  check(
    typeof id === "string" ||
      (typeof id === "number" && Number.isSafeInteger(id) && id > 0),
  );
  check(/^[A-Za-z0-9_-]{1,128}$/.test(String(id)) && id !== "0");
  return { id: String(id), filled };
}
function same(id: string, actual: unknown) {
  check(receipt(actual).id === id);
}
function kraken<T>({ error, result }: { error: string[]; result: T }) {
  check(!error.length);
  return result;
}
function bybit<T>({ retCode, result }: { retCode: number; result: T }) {
  check(retCode === 0);
  return result;
}
function data<T>(res: { code: string; data: T }, code: string) {
  check(res.code === code);
  return res.data;
}
function htx<T>(res: { status: string; data: T }) {
  check(res.status === "ok");
  return res.data;
}
const network = { timeout: 10000, maxRedirects: 0 };
export const sandboxVenues = new Set<Venue>([
  "binance",
  "bybit",
  "coinbase",
  "gateio",
  "hyperliquid",
]);

export function market(
  venue: Venue,
  pair: string,
  auth?: Credentials,
  sandbox = false,
): Market {
  if (sandbox)
    check(!auth && sandboxVenues.has(venue), "Public sandbox unavailable");
  const [base, quote] = symbolSchema.parse(pair).split("/");
  const compact = pair.replace("/", ""),
    dashed = pair.replace("/", "-");
  const credentials = auth ? { apiKey: auth.key, apiSecret: auth.secret } : {};
  const pass = { ...credentials, apiPass: auth?.pass };
  switch (venue) {
    case "gateio": {
      const c = new Gate({ ...credentials, useTestnet: sandbox }, network);
      const currency_pair = pair.replace("/", "_");
      return {
        async ticker() {
          return decimal(first(await c.getSpotTicker({ currency_pair })).last);
        },
        async book() {
          return book(await c.getSpotOrderBook({ currency_pair, limit: 20 }));
        },
        async rules() {
          const r = await c.getSpotCurrencyPair({ currency_pair });
          check(r.id === currency_pair);
          return {
            priceStep: step(r.precision),
            quantityStep: step(r.amount_precision),
            minQuantity: r.min_base_amount,
            maxQuantity: r.max_base_amount,
            minNotional: r.min_quote_amount,
            tradable: r.trade_status === "tradable",
          };
        },
        async submit({ side, price, quantity, postOnly }) {
          const r = await c.submitSpotOrder({
            currency_pair,
            account: "spot",
            type: "limit",
            side,
            price,
            amount: quantity,
            time_in_force: postOnly ? "poc" : "gtc",
          });
          return receipt(r.id, r.status === "closed");
        },
        async terminal(id) {
          const r = await c.getSpotOrder({
            order_id: id,
            currency_pair,
            account: "spot",
          });
          same(id, r.id);
          return terminal(r.status ?? "");
        },
        async cancel(id) {
          same(
            id,
            (
              await c.cancelSpotOrder({
                currency_pair,
                order_id: id,
                account: "spot",
              })
            ).id,
          );
        },
      };
    }
    case "kucoin": {
      const c = new Kucoin(
        { ...credentials, apiPassphrase: auth?.pass },
        network,
      );
      const symbol = dashed;
      return {
        async ticker() {
          return decimal(data(await c.getTicker({ symbol }), "200000").price);
        },
        async book() {
          return book(data(await c.getOrderBookLevel20({ symbol }), "200000"));
        },
        async rules() {
          const r = data(await c.getSymbol({ symbol }), "200000");
          check(r.symbol === symbol);
          return {
            priceStep: decimal(r.priceIncrement),
            quantityStep: decimal(r.baseIncrement),
            minQuantity: r.baseMinSize,
            maxQuantity: r.baseMaxSize,
            minNotional: r.minFunds,
            tradable: r.enableTrading,
          };
        },
        async submit({ side, price, quantity, postOnly }) {
          return receipt(
            data(
              await c.submitHFOrder({
                symbol,
                side,
                price,
                size: quantity,
                type: "limit",
                postOnly,
                timeInForce: "GTC",
                clientOid: c.generateNewOrderID(),
              }),
              "200000",
            ).orderId,
          );
        },
        asynchronousCancel: true,
        async terminal(id) {
          const r = data(
            await c.getHFOrderDetailsByOrderId({ orderId: id, symbol }),
            "200000",
          );
          same(id, r.id);
          check(r.active === false);
          return r.cancelExist ? "cancelled" : "filled";
        },
        async cancel(orderId) {
          same(
            orderId,
            data(await c.cancelHFOrder({ symbol, orderId }), "200000").orderId,
          );
        },
      };
    }
    case "coinbase": {
      const c = new CBAdvancedTradeClient(
        { ...credentials, useSandbox: sandbox },
        network,
      );
      const product_id = dashed;
      // Advanced Trade's static sandbox lacks public market data.
      const exchange = sandbox
        ? new CBExchangeClient({ useSandbox: true }, network)
        : undefined;
      return {
        async ticker() {
          if (exchange)
            return decimal(
              (await exchange.getProductTicker({ product_id })).price,
            );
          return decimal((await c.getPublicProduct({ product_id })).price);
        },
        async book() {
          if (exchange)
            return book(await exchange.getProductBook({ product_id }));
          const r = (await c.getPublicProductBook({ product_id, limit: 20 }))
            .pricebook;
          const level = ({ price, size }: { price: string; size: string }) => [
            price,
            size,
          ];
          return book({ bids: r.bids.map(level), asks: r.asks.map(level) });
        },
        async rules() {
          if (exchange) {
            const r = await exchange.getProduct({ product_id });
            check(r.id === product_id);
            return {
              priceStep: decimal(r.quote_increment),
              quantityStep: decimal(r.base_increment),
              tradable: r.status === "online",
            };
          }
          const r = await c.getPublicProduct({ product_id });
          check(r.product_id === product_id);
          return {
            priceStep: decimal(r.price_increment || r.quote_increment),
            quantityStep: decimal(r.base_increment),
            minQuantity: r.base_min_size,
            maxQuantity: r.base_max_size,
            minNotional: r.quote_min_size,
            postOnlyRequired: r.post_only,
            tradable:
              r.product_type === "SPOT" &&
              !r.trading_disabled &&
              !r.is_disabled &&
              !r.cancel_only,
          };
        },
        async submit({ side, price, quantity, postOnly }) {
          const r = await c.submitOrder({
            product_id,
            side: side === "buy" ? "BUY" : "SELL",
            order_configuration: {
              limit_limit_gtc: {
                base_size: quantity,
                limit_price: price,
                post_only: postOnly,
              },
            },
          });
          check(r.success);
          return receipt(r.success_response?.order_id);
        },
        asynchronousCancel: true,
        async terminal(id) {
          const { order } = await c.getOrder({ order_id: id });
          same(id, order.order_id);
          return terminal(order.status);
        },
        async cancel(id) {
          const r = first((await c.cancelOrders({ order_ids: [id] })).results);
          check(r.success);
          same(id, r.order_id);
        },
      };
    }
    case "hyperliquid": {
      const c = new Hyperliquid(
        { privateKey: auth?.secret, testnet: sandbox },
        network,
      );
      async function spot() {
        const meta = await c.getSpotMetadata();
        const tokens = new Map(meta.tokens.map((t) => [t.index, t]));
        const matches = meta.universe.filter(
          (p) =>
            tokens.get(p.tokens[0])?.name === base &&
            tokens.get(p.tokens[1])?.name === quote,
        );
        check(matches.length === 1);
        const p = first(matches);
        const token = tokens.get(p.tokens[0]);
        check(token && Number.isSafeInteger(p.index) && p.index >= 0);
        return { coin: p.name, assetId: 10000 + p.index, sz: token.szDecimals };
      }
      return {
        async ticker() {
          const { coin } = await spot();
          return decimal((await c.getAllMids())[coin]);
        },
        async book() {
          const { coin } = await spot();
          const { levels } = await c.getOrderBook({ coin });
          const level = ({ px, sz }: { px: string; sz: string }) => [px, sz];
          return book({
            bids: levels[0].map(level),
            asks: levels[1].map(level),
          });
        },
        async rules() {
          const { assetId, sz } = await spot();
          return {
            priceStep: step(8 - sz),
            quantityStep: step(sz),
            minNotional: "10",
            assetId,
            tradable: true,
          };
        },
        async submit({ side, price, quantity, postOnly }, assetId) {
          check(assetId !== undefined && assetId >= 10000);
          const res = await c.submitLimitOrder({
            symbol: assetId,
            side,
            price,
            size: quantity,
            postOnly,
          });
          check(res.status === "ok");
          const status = first(res.response.data.statuses);
          check(!("error" in status));
          return "resting" in status
            ? receipt(status.resting.oid)
            : receipt(status.filled.oid, true);
        },
        async terminal(id) {
          const result = await c.getOrderStatus({ oid: id });
          check(result.status === "order");
          same(id, result.order.order.oid);
          return terminal(result.order.status);
        },
        async cancel(id, assetId) {
          check(
            assetId !== undefined &&
              assetId >= 10000 &&
              Number.isSafeInteger(Number(id)) &&
              String(Number(id)) === id,
          );
          const res = await c.cancelOrders({
            cancels: [{ a: assetId, o: Number(id) }],
          });
          check(
            res.status === "ok" && res.response.data.statuses[0] === "success",
          );
        },
      };
    }
    case "kraken": {
      const c = new Kraken(credentials, network);
      const symbol = compact.replace(/^BTC/, "XBT");
      return {
        async ticker() {
          return decimal(
            first(Object.values(kraken(await c.getTicker({ pair: symbol }))))
              .c[0],
          );
        },
        async book() {
          return book(
            first(
              Object.values(
                kraken(await c.getOrderBook({ pair: symbol, count: 20 })),
              ),
            ),
          );
        },
        async rules() {
          const r = first(
            Object.values(kraken(await c.getAssetPairs({ pair: symbol }))),
          );
          check(r.altname === symbol);
          return {
            priceStep: r.tick_size
              ? decimal(r.tick_size)
              : step(r.pair_decimals),
            quantityStep: step(r.lot_decimals),
            minQuantity: r.ordermin,
            minNotional: r.costmin,
            tradable: r.status === "online",
          };
        },
        async submit({ side, price, quantity, postOnly }) {
          const r = kraken(
            await c.submitOrder({
              pair: symbol,
              type: side,
              price,
              volume: quantity,
              ordertype: "limit",
              ...(postOnly ? { oflags: "post" } : {}),
            }),
          );
          check(r.txid.length === 1);
          return receipt(first(r.txid));
        },
        async terminal(id) {
          const r = kraken(await c.getOrders({ txid: id }))[id];
          check(r);
          return terminal(r.status);
        },
        async cancel(txid) {
          check(kraken(await c.cancelOrder({ txid })).count === 1);
        },
      };
    }
    case "htx": {
      const c = new Htx(credentials, network);
      const symbol = compact.toLowerCase();
      return {
        async ticker() {
          const r = await c.getTicker({ symbol });
          check(r.status === "ok");
          return decimal(r.tick.close);
        },
        async book() {
          const r = await c.getMarketDepth({
            symbol,
            type: "step0",
            depth: 20,
          });
          check(r.status === "ok");
          return book(r.tick);
        },
        async rules() {
          const r = htx(
            await c.getMarketSymbolsSettings({ symbols: symbol }),
          ).find((x) => x.symbol === symbol);
          check(r);
          return {
            priceStep: step(r.pp),
            quantityStep: step(r.ap),
            minNotional: r.minov?.toString(),
            tradable: r.state === "online",
          };
        },
        async submit({ side, price, quantity, postOnly }) {
          check(auth?.account);
          return receipt(
            htx(
              await c.submitOrder({
                "account-id": auth.account,
                symbol,
                type: postOnly ? `${side}-limit-maker` : `${side}-limit`,
                price,
                amount: quantity,
              }),
            ),
          );
        },
        asynchronousCancel: true,
        async terminal(id) {
          const r = htx(await c.getOrder({ orderId: id }));
          same(id, r.id);
          return terminal(r.state);
        },
        async cancel(orderId) {
          same(orderId, htx(await c.cancelOrderById({ orderId })));
        },
      };
    }
    case "binance": {
      const c = new MainClient(
        {
          api_key: auth?.key,
          api_secret: auth?.secret,
          disableTimeSync: true,
          testnet: sandbox,
        },
        network,
      );
      const symbol = compact;
      return {
        async ticker() {
          const r = await c.getSymbolPriceTicker({ symbol });
          check(!Array.isArray(r));
          return decimal(r.price);
        },
        async book() {
          return book(await c.getOrderBook({ symbol, limit: 20 }));
        },
        async rules() {
          const r = first((await c.getExchangeInfo({ symbol })).symbols);
          check(r.symbol === symbol);
          const price = r.filters.find((f) => f.filterType === "PRICE_FILTER");
          const lot = r.filters.find((f) => f.filterType === "LOT_SIZE");
          const min = r.filters.find(
            (f) =>
              f.filterType === "MIN_NOTIONAL" || f.filterType === "NOTIONAL",
          );
          check(price && lot);
          return {
            priceStep: decimal(price.tickSize),
            quantityStep: decimal(lot.stepSize),
            minQuantity: lot.minQty.toString(),
            maxQuantity: lot.maxQty.toString(),
            minNotional: min?.minNotional.toString(),
            tradable: r.status === "TRADING" && r.isSpotTradingAllowed,
          };
        },
        async submit({ side, price, quantity, postOnly }) {
          const r = await c.submitNewOrder({
            symbol,
            side: side === "buy" ? "BUY" : "SELL",
            price,
            quantity,
            ...(postOnly
              ? { type: "LIMIT_MAKER" as const }
              : { type: "LIMIT" as const, timeInForce: "GTC" as const }),
            newOrderRespType: "RESULT",
          });
          return receipt(r.orderId, r.status === "FILLED");
        },
        async terminal(id) {
          const r = await c.getOrder({ symbol, orderId: id });
          same(id, r.orderId);
          return terminal(r.status);
        },
        async cancel(orderId) {
          same(orderId, (await c.cancelOrder({ symbol, orderId })).orderId);
        },
      };
    }
    case "bybit": {
      const c = new RestClientV5(
        {
          key: auth?.key,
          secret: auth?.secret,
          testnet: sandbox,
          enable_time_sync: false,
        },
        network,
      );
      const params = { symbol: compact, category: "spot" } as const;
      return {
        async ticker() {
          return decimal(
            first(bybit(await c.getTickers(params)).list).lastPrice,
          );
        },
        async book() {
          const r = bybit(await c.getOrderbook({ ...params, limit: 20 }));
          return book({ asks: r.a, bids: r.b });
        },
        async rules() {
          const r = first(bybit(await c.getInstrumentsInfo(params)).list);
          check(r.symbol === compact);
          const lot = r.lotSizeFilter;
          return {
            priceStep: decimal(r.priceFilter.tickSize),
            quantityStep: decimal(lot.basePrecision),
            minQuantity: lot.minOrderQty,
            maxQuantity: lot.maxOrderQty,
            minNotional: lot.minOrderAmt,
            tradable: r.status === "Trading",
          };
        },
        async submit({ side, price, quantity, postOnly }) {
          return receipt(
            bybit(
              await c.submitOrder({
                ...params,
                side: side === "buy" ? "Buy" : "Sell",
                orderType: "Limit",
                price,
                qty: quantity,
                timeInForce: postOnly ? "PostOnly" : "GTC",
              }),
            ).orderId,
          );
        },
        asynchronousCancel: true,
        async terminal(id) {
          const r = first(
            bybit(await c.getHistoricOrders({ ...params, orderId: id })).list,
          );
          same(id, r.orderId);
          return terminal(r.orderStatus);
        },
        async cancel(orderId) {
          same(
            orderId,
            bybit(await c.cancelOrder({ ...params, orderId })).orderId,
          );
        },
      };
    }
    case "okx": {
      const c = new Okx(pass, network);
      const instId = dashed;
      return {
        async ticker() {
          return decimal(first(await c.getTicker({ instId })).last);
        },
        async book() {
          return book(first(await c.getOrderBook({ instId, sz: "20" })));
        },
        async rules() {
          const r = first(await c.getInstruments({ instId, instType: "SPOT" }));
          check(r.instId === instId);
          return {
            priceStep: decimal(r.tickSz),
            quantityStep: decimal(r.lotSz),
            minQuantity: r.minSz,
            maxQuantity: r.maxLmtSz,
            tradable: r.state === "live",
          };
        },
        async submit({ side, price, quantity, postOnly }) {
          const r = first(
            await c.submitOrder({
              instId,
              tdMode: "cash",
              side,
              px: price,
              sz: quantity,
              ordType: postOnly ? "post_only" : "limit",
            }),
          );
          check(r.sCode === "0");
          return receipt(r.ordId);
        },
        asynchronousCancel: true,
        async terminal(id) {
          const r = first(await c.getOrderDetails({ instId, ordId: id }));
          same(id, r.ordId);
          return terminal(r.state);
        },
        async cancel(ordId) {
          const r = first(await c.cancelOrder({ instId, ordId }));
          check(r.sCode === "0");
          same(ordId, r.ordId);
        },
      };
    }
    case "bitget": {
      const c = new RestClientV2(pass, network);
      const symbol = compact;
      return {
        async ticker() {
          return decimal(
            first(data(await c.getSpotTicker({ symbol }), "00000")).lastPr,
          );
        },
        async book() {
          return book(
            data(
              await c.getSpotOrderBookDepth({
                symbol,
                limit: "20",
                type: "step0",
              }),
              "00000",
            ),
          );
        },
        async rules() {
          const r = first(data(await c.getSpotSymbolInfo({ symbol }), "00000"));
          check(r.symbol === symbol);
          return {
            priceStep: step(r.pricePrecision),
            quantityStep: step(r.quantityPrecision),
            minQuantity: r.minTradeAmount,
            maxQuantity: r.maxTradeAmount,
            minNotional: r.minTradeUSDT,
            tradable: r.status === "online",
          };
        },
        async submit({ side, price, quantity, postOnly }) {
          return receipt(
            data(
              await c.spotSubmitOrder({
                symbol,
                side,
                orderType: "limit",
                price,
                size: quantity,
                force: postOnly ? "post_only" : "gtc",
              }),
              "00000",
            ).orderId,
          );
        },
        asynchronousCancel: true,
        async terminal(id) {
          const r = first(data(await c.getSpotOrder({ orderId: id }), "00000"));
          same(id, r.orderId);
          return terminal(r.status);
        },
        async cancel(orderId) {
          same(
            orderId,
            data(await c.spotCancelOrder({ symbol, orderId }), "00000").orderId,
          );
        },
      };
    }
  }
}
export const reads = ["ticker", "book", "rules"] as const;
export type Read = (typeof reads)[number];
export const defaultSymbol = (v: Venue) =>
  v === "hyperliquid"
    ? "HYPE/USDC"
    : v === "coinbase" || v === "kraken"
      ? "BTC/USD"
      : "BTC/USDT";
export type MarketResult<K extends Read> = { venue: Venue; symbol: string } & (
  | { ok: true; data: Awaited<ReturnType<Market[K]>> }
  | { ok: false; error: string }
);
export function readMarkets<K extends Read>(
  kind: K,
  symbol?: string,
  venue?: Venue,
): Promise<MarketResult<K>[]>;
export async function readMarkets(kind: Read, symbol?: string, venue?: Venue) {
  check(reads.includes(kind), "Invalid data request");
  if (symbol !== undefined) symbolSchema.parse(symbol);
  return Promise.all(
    (venue === undefined ? venues : [venueSchema.parse(venue)]).map(
      async (v) => {
        const pair = symbol ?? defaultSymbol(v);
        try {
          return {
            venue: v,
            symbol: pair,
            ok: true as const,
            data: await market(v, pair)[kind](),
          };
        } catch {
          return {
            venue: v,
            symbol: pair,
            ok: false as const,
            error: "Market data unavailable",
          };
        }
      },
    ),
  );
}
