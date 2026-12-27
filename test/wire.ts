import axios, {
  type AxiosAdapter,
  type InternalAxiosRequestConfig,
} from "axios";
import { createRequire } from "node:module";
import { generateKeyPairSync, randomBytes } from "node:crypto";
import type { Venue } from "../src/model.js";

export function credentials(venue: Venue) {
  const secret =
    venue === "coinbase"
      ? generateKeyPairSync("ec", { namedCurve: "prime256v1" })
          .privateKey.export({ format: "pem", type: "sec1" })
          .toString()
      : venue === "hyperliquid"
        ? "0x" + randomBytes(32).toString("hex")
        : randomBytes(32).toString("base64");
  return {
    key: randomBytes(16).toString("hex"),
    secret,
    pass: randomBytes(16).toString("hex"),
    account: "123",
  };
}

export function intercept(
  handler: (request: InternalAxiosRequestConfig) => unknown,
) {
  const adapter: AxiosAdapter = async (config) => ({
    status: 200,
    statusText: "OK",
    headers: {},
    config,
    data: await handler(config),
  });
  axios.defaults.adapter = adapter;
  // The two CommonJS SDKs load a separate Axios instance.
  const commonJs = createRequire(import.meta.url)("axios") as typeof axios;
  commonJs.defaults.adapter = adapter;
}

export const binanceRules = {
  symbols: [
    {
      symbol: "BTCUSDT",
      status: "TRADING",
      isSpotTradingAllowed: true,
      filters: [
        { filterType: "PRICE_FILTER", tickSize: "0.01" },
        {
          filterType: "LOT_SIZE",
          stepSize: "0.001",
          minQty: "0.001",
          maxQty: "500",
        },
        { filterType: "NOTIONAL", minNotional: "1" },
      ],
    },
  ],
};
