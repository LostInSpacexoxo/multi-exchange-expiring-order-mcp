#!/usr/bin/env node
import { parseArgs } from "node:util";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { Orders, disclosure } from "./orders.js";
import {
  OrderError,
  check,
  orderSchema,
  preview,
  venueSchema,
} from "./model.js";
import { readMarkets } from "./venues.js";
import { createHttpServer, createMcpServer } from "./mcp.js";

const help = `multi-exchange-expiring-order-mcp [serve|ticker|book|rules|preview|place|list|expire|cancel-owned]
  serve defaults to stdio. --http PORT enables Streamable HTTP at 127.0.0.1 on /mcp.
  ticker, book, rules accept optional --venue and --symbol BASE/QUOTE.
  preview, place require --venue NAME --symbol BASE/QUOTE --side buy|sell
    --price DECIMAL --quantity DECIMAL --lifetime SECONDS [--limit|--post-only]
  cancel-owned requires --id JOURNAL_UUID.
  --db FILE selects the shared SQLite journal. Command results are JSON.
  --live --confirm authorizes live mutations or the server expiry loop.
  Live MCP mutations also require confirm=true. ${disclosure}`;
const output = (value: unknown) => console.log(JSON.stringify(value));

function sweep(orders: Orders) {
  const run = async () => {
    try {
      const results = await orders.expire(true);
      if (results.some((r) => r.status === "retry"))
        console.error("Cancellation unconfirmed. Will retry.");
    } catch {
      console.error("Expiry check failed. Will retry.");
    }
  };
  void run();
  const timer = setInterval(() => void run(), 1000);
  timer.unref();
}

async function main() {
  const { values: v, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      help: { type: "boolean", short: "h" },
      version: { type: "boolean" },
      live: { type: "boolean" },
      confirm: { type: "boolean" },
      json: { type: "boolean" },
      http: { type: "string" },
      db: { type: "string" },
      venue: { type: "string" },
      symbol: { type: "string" },
      price: { type: "string" },
      quantity: { type: "string" },
      side: { type: "string" },
      lifetime: { type: "string" },
      id: { type: "string" },
      limit: { type: "boolean" },
      "post-only": { type: "boolean" },
    },
  });
  if (v.live) console.error(disclosure);
  if (v.help) return console.log(help);
  if (v.version) return console.log("0.1.0");
  const command = positionals[0] ?? "serve";
  check(positionals.length <= 1, "Expected one command");
  // Never silently ignore a filter on an operation such as bulk expiry.
  const allowed = new Set(["json", "db", "live", "confirm"]);
  if (command === "serve") allowed.add("http");
  if (command === "cancel-owned") allowed.add("id");
  if (["preview", "place", "ticker", "rules", "book"].includes(command)) {
    allowed.add("venue").add("symbol");
  }
  if (["preview", "place"].includes(command)) {
    for (const key of [
      "price",
      "quantity",
      "side",
      "lifetime",
      "post-only",
      "limit",
    ])
      allowed.add(key);
  }
  check(
    Object.keys(v).every((key) => allowed.has(key)),
    "Option does not apply to this command",
  );
  if (command === "ticker" || command === "book" || command === "rules")
    return output(
      await readMarkets(
        command,
        v.symbol,
        venueSchema.optional().parse(v.venue),
      ),
    );
  const input = () => {
    check(!(v.limit && v["post-only"]), "Conflicting order types");
    check(
      /^\d+$/.test(v.lifetime ?? ""),
      "Expected an integer lifetime in seconds",
    );
    const parsed = orderSchema.safeParse({
      venue: v.venue,
      symbol: v.symbol,
      side: v.side,
      price: v.price,
      quantity: v.quantity,
      lifetimeSeconds: Number(v.lifetime),
      postOnly: !v.limit,
    });
    check(parsed.success, "Invalid order parameters. See --help");
    return parsed.data;
  };
  if (command === "preview") return output(preview(input()));
  check(
    ["serve", "place", "list", "expire", "cancel-owned"].includes(command),
    "Unknown command",
  );
  if (v.live && command !== "list")
    check(v.confirm, "Live operation requires --confirm");
  const orders = new Orders({ file: v.db, live: v.live });
  if (command === "serve") {
    if (v.http !== undefined) {
      const port = Number(v.http);
      check(
        Number.isInteger(port) && port >= 0 && port <= 65535,
        "Invalid port",
      );
      const http = createHttpServer(orders);
      await new Promise<void>((resolve, reject) =>
        http.once("error", reject).listen(port, "127.0.0.1", resolve),
      );
      const address = http.address();
      if (address && typeof address === "object")
        console.error(`Listening on http://127.0.0.1:${address.port}/mcp`);
    } else {
      const server = createMcpServer(orders);
      await server.connect(new StdioServerTransport());
    }
    if (v.live) sweep(orders);
    return;
  }
  try {
    switch (command) {
      case "place":
        return output(await orders.place(input(), v.confirm));
      case "list":
        return output(orders.list());
      case "expire":
        return output(await orders.expire(v.confirm));
      case "cancel-owned":
        return output(await orders.cancelOwned(v.id ?? "", v.confirm));
    }
  } finally {
    orders.close();
  }
}
main().catch((error) => {
  console.error(
    JSON.stringify({
      error:
        error instanceof OrderError
          ? error.message
          : "Command failed. Check options and journal access.",
    }),
  );
  process.exitCode = 1;
});
