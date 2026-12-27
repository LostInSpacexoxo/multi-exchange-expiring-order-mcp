import { createServer } from "node:http";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { z } from "zod";
import {
  OrderError,
  orderSchema,
  preview,
  symbolSchema,
  venueSchema,
} from "./model.js";
import { readMarkets, reads } from "./venues.js";
import { disclosure, type Orders } from "./orders.js";

const read = { readOnlyHint: true, destructiveHint: false };
const write = { readOnlyHint: false, destructiveHint: true };
const confirm = z
  .boolean()
  .optional()
  .describe("Set true only with explicit authorization for live execution.");
async function result(run: () => unknown) {
  try {
    const value = await run();
    return {
      content: [{ type: "text" as const, text: JSON.stringify(value) }],
      structuredContent: { result: value },
    };
  } catch (err) {
    return {
      isError: true,
      content: [
        {
          type: "text" as const,
          text: err instanceof OrderError ? err.message : "Operation failed",
        },
      ],
    };
  }
}
export function createMcpServer(orders: Orders) {
  const server = new McpServer({
    name: "multi-exchange-expiring-order-mcp",
    version: "0.1.0",
  });
  const selection = z.strictObject({
    venue: venueSchema.optional(),
    symbol: symbolSchema.optional(),
  });
  for (const kind of reads)
    server.registerTool(
      kind === "rules"
        ? "venue_rules"
        : kind === "book"
          ? "order_book"
          : "ticker",
      {
        description: `Read public spot ${kind} data. Omit venue for all ten venues and symbol for venue defaults. Symbols use BASE/QUOTE.`,
        inputSchema: selection,
        annotations: read,
      },
      ({ symbol, venue }) => result(() => readMarkets(kind, symbol, venue)),
    );
  server.registerTool(
    "preview",
    {
      description:
        "Compute local USD-equivalent limit notional. Price and base quantity are decimal strings. Post-only by default.",
      inputSchema: orderSchema,
      annotations: read,
    },
    (order) => result(() => preview(order)),
  );
  server.registerTool(
    "place_expiring_order",
    {
      description:
        "Place a spot limit with client-side expiry. Dry run unless live server. Requires explicit live confirmation. " +
        disclosure,
      inputSchema: orderSchema.extend({ confirm }),
      annotations: write,
    },
    ({ confirm, ...order }) => result(() => orders.place(order, confirm)),
  );
  server.registerTool(
    "list_owned",
    {
      description: "List journal entries bound to configured credentials.",
      inputSchema: z.strictObject({}),
      annotations: read,
    },
    () => result(() => orders.list()),
  );
  server.registerTool(
    "expire",
    {
      description: "Cancel only owned open orders past their local deadline.",
      inputSchema: z.strictObject({ confirm }),
      annotations: write,
    },
    ({ confirm }) => result(() => orders.expire(confirm)),
  );
  server.registerTool(
    "cancel_owned",
    {
      description: "Cancel one owned open order early by local journal UUID.",
      inputSchema: z.strictObject({ id: z.uuid(), confirm }),
      annotations: write,
    },
    ({ id, confirm }) => result(() => orders.cancelOwned(id, confirm)),
  );
  return server;
}

// Stateless Streamable HTTP. A fresh transport per request prevents session crossover.
export function createHttpServer(orders: Orders) {
  return createServer(async (req, res) => {
    if (
      !/^127\.0\.0\.1(:\d+)?$/.test(req.headers.host ?? "") ||
      req.headers.origin !== undefined
    ) {
      res.writeHead(403).end();
      return;
    }
    if (req.url !== "/mcp") {
      res.writeHead(404).end();
      return;
    }
    if (req.method !== "POST") {
      res.writeHead(405, { Allow: "POST" }).end();
      return;
    }
    const server = createMcpServer(orders);
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });
    res.once("close", () => void server.close());
    try {
      await server.connect(transport);
      await transport.handleRequest(req, res);
    } catch {
      if (!res.headersSent) res.writeHead(500);
      res.end();
    }
  });
}
