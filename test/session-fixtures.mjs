import { URL } from "node:url";
import { createRequire } from "node:module";
import { randomBytes } from "node:crypto";

process.env.BINANCE_API_KEY = randomBytes(16).toString("hex");
process.env.BINANCE_API_SECRET = randomBytes(32).toString("base64");
const axios = createRequire(import.meta.url)("axios");
axios.defaults.adapter = async (config) => {
  const url = new URL(config.url);
  let data;
  if (url.pathname.endsWith("/exchangeInfo")) {
    data = {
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
          ],
        },
      ],
    };
  } else if (config.method === "post") data = { orderId: 84, status: "NEW" };
  else if (
    config.method === "delete" &&
    url.searchParams.get("orderId") === "84"
  )
    data = { orderId: 84, status: "CANCELED" };
  else throw new Error("Unmocked request");
  return { data, status: 200, statusText: "OK", headers: {}, config };
};
