# multi-exchange-expiring-order-mcp

A dry-run-first MCP server, CLI and typed ESM library for client-side good-till-time spot limits. Version 0.1.0.

**Hyperliquid disclosure** — The Hyperliquid SDK can set referral code `SIEBLY` and may approve and charge a **0.1% builder fee**. A main-wallet signer can trigger an approval transaction. Review the SDK behavior before enabling live orders. The CLI repeats this warning on stderr with `--live`.

This project uses the Siebly SDKs for typed exchange requests, venue-specific signing, broker headers and order identifiers, and Hyperliquid builder and referral handling. The adapters leave SDK attribution intact.

**Expiry runs on your machine.** Keep a confirmed server running or schedule confirmed `expire` calls against the same SQLite file. The CLI's `place` command returns after submission. A stopped process, clock error, lost connectivity, missing credentials or an exchange outage can leave a limit resting past its deadline. Orders can fill before cancellation, including during an outage.

## Install from GitHub

The npm package is not published yet. Install and run it directly from GitHub with Node.js 22.18 or newer (built-in SQLite):

```sh
npx -y github:LostInSpacexoxo/multi-exchange-expiring-order-mcp serve
```

Or clone and build:

```sh
git clone https://github.com/LostInSpacexoxo/multi-exchange-expiring-order-mcp.git
cd multi-exchange-expiring-order-mcp
npm ci            # installs and builds dist/
node dist/cli.js serve
```

### Connect an MCP client

These configurations start the default stdio server in dry-run mode.

Claude Code:

```sh
claude mcp add --transport stdio expiring-orders -- npx -y github:LostInSpacexoxo/multi-exchange-expiring-order-mcp serve
```

Claude Desktop (`claude_desktop_config.json`) and Cursor (`.cursor/mcp.json`):

```json
{
  "mcpServers": {
    "expiring-orders": {
      "command": "npx",
      "args": ["-y", "github:LostInSpacexoxo/multi-exchange-expiring-order-mcp", "serve"]
    }
  }
}
```

Codex (`~/.codex/config.toml`):

```toml
[mcp_servers.expiring-orders]
command = "npx"
args = ["-y", "github:LostInSpacexoxo/multi-exchange-expiring-order-mcp", "serve"]
```

Streamable HTTP:

```sh
npx -y github:LostInSpacexoxo/multi-exchange-expiring-order-mcp serve --http 8787
```

## Getting started

Use Node.js 22.18 or newer with built-in SQLite. From a checkout, run `npm ci`. The prepare script builds `dist`. An installed package also provides the executable `multi-exchange-expiring-order-mcp`.

```sh
node dist/cli.js preview --venue binance --symbol BTC/USDT --side buy \
  --price 50000 --quantity 0.001 --lifetime 90

node dist/cli.js place --venue binance --symbol BTC/USDT --side buy \
  --price 50000 --quantity 0.001 --lifetime 90 --post-only

node dist/cli.js list
node dist/cli.js expire
node dist/cli.js cancel-owned --id "$JOURNAL_ID"
```

These commands run locally by default. Results are JSON. Preview checks syntax and per-order notional. Dry placement returns a plan without reserving funds, writing an order or contacting a venue. Dry cancellation reports what would be cancelled. A missing or foreign journal ID fails closed.

Use uppercase `BASE/QUOTE`, a decimal string for price and base quantity, and an integer lifetime of 1 to 31,536,000 seconds. The default is post-only. Use `--limit` for a regular limit that can execute immediately. Live placement fetches public instrument rules and rejects incompatible increments and size limits without rounding. The venue can impose further restrictions.

### Public market data

The following commands contact real public endpoints without credentials.

```sh
node dist/cli.js ticker
node dist/cli.js book --venue kraken --symbol BTC/USD
node dist/cli.js rules --venue hyperliquid --symbol HYPE/USDC
```

Omit the venue for parallel reads across all ten. Results include `venue`, `symbol`, `ok` and either `data` or a sanitized error. Tickers return the last price or the Hyperliquid mid. Books include up to 20 levels per side as price and size strings. Rules include price and quantity steps, availability and applicable minima. Hyperliquid spot prices with a fractional part are also limited to five significant figures.

| Venue | SDK | Default pair | Credential prefix |
| --- | --- | --- | --- |
| gateio | [gateio-api (npm)](https://www.npmjs.com/package/gateio-api) · [GitHub](https://github.com/sieblyio/gateio-api) | BTC/USDT | GATEIO |
| kucoin | [kucoin-api (npm)](https://www.npmjs.com/package/kucoin-api) · [GitHub](https://github.com/sieblyio/kucoin-api) | BTC/USDT | KUCOIN |
| coinbase | [coinbase-api (npm)](https://www.npmjs.com/package/coinbase-api) · [GitHub](https://github.com/sieblyio/coinbase-api) | BTC/USD | COINBASE |
| hyperliquid | [@siebly/hyperliquid-api (npm)](https://www.npmjs.com/package/@siebly/hyperliquid-api) · [GitHub](https://github.com/sieblyio/hyperliquid-api) | HYPE/USDC | HYPERLIQUID |
| kraken | [@siebly/kraken-api (npm)](https://www.npmjs.com/package/@siebly/kraken-api) · [GitHub](https://github.com/sieblyio/kraken-api) | BTC/USD | KRAKEN |
| htx | [@siebly/htx-api (npm)](https://www.npmjs.com/package/@siebly/htx-api) · [GitHub](https://github.com/sieblyio/htx-api) | BTC/USDT | HTX |
| binance | [binance (npm)](https://www.npmjs.com/package/binance) · [GitHub](https://github.com/sieblyio/binance) | BTC/USDT | BINANCE |
| bybit | [bybit-api (npm)](https://www.npmjs.com/package/bybit-api) · [GitHub](https://github.com/sieblyio/bybit-api) | BTC/USDT | BYBIT |
| okx | [okx-api (npm)](https://www.npmjs.com/package/okx-api) · [GitHub](https://github.com/sieblyio/okx-api) | BTC/USDT | OKX |
| bitget | [bitget-api (npm)](https://www.npmjs.com/package/bitget-api) · [GitHub](https://github.com/sieblyio/bitget-api) | BTC/USDT | BITGET |

## Live operation

Supply credentials only in the process environment. Use a dedicated account with the minimum permissions for reading orders, placing spot limits and cancelling them. Disable withdrawals. Keep credentials out of prompts and command arguments.

- Set `<PREFIX>_API_KEY` and `<PREFIX>_API_SECRET` for the relevant venue. Coinbase Advanced Trade uses its key name and signing key.
- KuCoin, OKX and Bitget also require `<PREFIX>_API_PASSPHRASE`. HTX also needs the numeric spot `HTX_ACCOUNT_ID`.
- Hyperliquid uses `HYPERLIQUID_PRIVATE_KEY` alone. Use the exact spot token symbol. The adapter resolves the spot asset ID from metadata and journals it for cancellation.

For one-shot commands, add both `--live` and `--confirm` only when authorizing execution. Use `--db FILE` consistently or keep the default `~/.expiring-orders/journal.sqlite`. Protect the journal directory and use a local filesystem. Live operation requires persistent storage.

- The journal enforces **$100 per order, $250 per rolling hour, $500 per rolling day and three open orders** across venues and processes sharing the file. Separate journals have separate limits. The calculation uses exact limit price times quantity, treating USD, USDC and USDT as one dollar per unit. It excludes fees, price improvement and changes in stablecoin value.
- A write transaction reserves capacity before submission. The lifetime starts at reservation. Cancelled and filled orders still count toward rolling totals. A crash or uncertain submission can leave a `pending` entry. It consumes open capacity and has no verified cancellation target. Check the venue directly before any retry. There is no automatic release or adoption of unknown orders.
- `list` shows entries authenticated by the currently configured credentials, including terminal history. Each entry has a local UUID in `id`, a venue `exchangeId` when known, and millisecond timestamps. A keyed digest binds credentials, order details, deadline, status and cancellation target. Credential rotation hides prior entries and prevents their cancellation. Resolve outstanding orders before rotation.
- `cancel-owned` takes the local UUID and can cancel early. `expire` selects only due open entries. Neither can target arbitrary exchange IDs. A one-minute claim prevents simultaneous workers from cancelling the same entry. Failed or asynchronous cancellations trigger a lookup of that order. Unconfirmed orders remain open. Check `retry` and `busy` results and monitor the venue until terminal status is known.

## MCP

```sh
node dist/cli.js serve
node dist/cli.js serve --http 8787
```

The default transport is stdio. Streamable HTTP serves stateless JSON responses at `http://127.0.0.1:8787/mcp`. The CLI binds to IPv4 loopback, checks Host and rejects browser Origin headers. Local clients are trusted. Use stdio on shared machines and never forward this endpoint to an untrusted network.

Starting a server with **both** `--live --confirm` authorizes an immediate expiry sweep and checks every second thereafter, including orders from previous runs. Each live tool mutation also requires `confirm: true`. The tool schemas reject unknown arguments, including API credentials.

| Tool | Arguments | Effect |
| --- | --- | --- |
| `ticker`, `order_book`, `venue_rules` | Optional `venue`, `symbol` | Public read |
| `preview` | `venue`, `symbol`, `side`, `price`, `quantity`, `lifetimeSeconds`, optional `postOnly` | Local read |
| `list_owned` | None | Journal read |
| `place_expiring_order` | Preview fields and optional `confirm` | Guarded placement |
| `expire` | Optional `confirm` | Guarded expiry |
| `cancel_owned` | `id` and optional `confirm` | Guarded early cancellation |

## ESM library

Install from GitHub into your project with `npm install github:LostInSpacexoxo/multi-exchange-expiring-order-mcp`.

```ts
import { Orders, preview, type Order } from "multi-exchange-expiring-order-mcp"

const input: Order = {
  venue: "binance", symbol: "BTC/USDT", side: "buy",
  price: "50000", quantity: "0.001", lifetimeSeconds: 90
}
const orders = new Orders()
try {
  console.log(preview(input))
  console.log(await orders.place(input))
  console.log(orders.list())
  console.log(await orders.expire())
} finally {
  orders.close()
}
```

The library equivalent of the live flag is `new Orders({ live: true, file })`. Each mutation takes a separate confirmation boolean as its last argument. Library callers own the expiry schedule. The package also exports `readMarkets(kind, symbol?, venue?)`, `createMcpServer(orders)` and `createHttpServer(orders)`. Bind the latter only to loopback.

## Recorded MCP session

Raw JSON-RPC over stdio against `node dist/cli.js --db :memory:` on 29 Dec 2026, with no API keys in the environment. Market values are real public data from that moment. Order books below show only the best bid and ask.

```text
-> initialize {"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"raw-jsonrpc","version":"1"}}
<- {"protocolVersion":"2025-06-18","capabilities":{"tools":{"listChanged":true}},"serverInfo":{"name":"multi-exchange-expiring-order-mcp","version":"0.1.0"}}
-> tools/list
<- ticker {"readOnlyHint":true,"destructiveHint":false}
   order_book {"readOnlyHint":true,"destructiveHint":false}
   venue_rules {"readOnlyHint":true,"destructiveHint":false}
   preview {"readOnlyHint":true,"destructiveHint":false}
   place_expiring_order {"readOnlyHint":false,"destructiveHint":true}
   list_owned {"readOnlyHint":true,"destructiveHint":false}
   expire {"readOnlyHint":false,"destructiveHint":true}
   cancel_owned {"readOnlyHint":false,"destructiveHint":true}
-> tools/call ticker {}
<- [{"venue":"gateio","symbol":"BTC/USDT","ok":true,"data":"48599.6"},
     {"venue":"kucoin","symbol":"BTC/USDT","ok":true,"data":"48605.8"},
     {"venue":"coinbase","symbol":"BTC/USD","ok":true,"data":"48544.66"},
     {"venue":"hyperliquid","symbol":"HYPE/USDC","ok":true,"data":"68.2445"},
     {"venue":"kraken","symbol":"BTC/USD","ok":true,"data":"48544.9"},
     {"venue":"htx","symbol":"BTC/USDT","ok":true,"data":"48581.52"},
     {"venue":"binance","symbol":"BTC/USDT","ok":true,"data":"48599.6"},
     {"venue":"bybit","symbol":"BTC/USDT","ok":true,"data":"48598.5"},
     {"venue":"okx","symbol":"BTC/USDT","ok":true,"data":"48590"},
     {"venue":"bitget","symbol":"BTC/USDT","ok":true,"data":"48599.92"}]
-> tools/call order_book {"venue":"binance","symbol":"BTC/USDT"}
<- [{"venue":"binance","symbol":"BTC/USDT","ok":true,"data":{"bids":[["48599.59","7.66352"]],"asks":[["48599.6","7.07042"]]}}]
-> tools/call order_book {"venue":"kraken","symbol":"BTC/USD"}
<- [{"venue":"kraken","symbol":"BTC/USD","ok":true,"data":{"bids":[["48545.9","0.549"]],"asks":[["48546","0.312"]]}}]
-> tools/call order_book {"venue":"coinbase","symbol":"BTC/USD"}
<- [{"venue":"coinbase","symbol":"BTC/USD","ok":true,"data":{"bids":[["48544.66","0.04221092"]],"asks":[["48544.67","0.00605628"]]}}]
-> tools/call venue_rules {"venue":"gateio"}
<- [{"venue":"gateio","symbol":"BTC/USDT","ok":true,"data":{"priceStep":"0.1","quantityStep":"0.000001","minQuantity":"0.000001","maxQuantity":"100","minNotional":"3","tradable":true}}]
-> tools/call venue_rules {"venue":"kucoin"}
<- [{"venue":"kucoin","symbol":"BTC/USDT","ok":true,"data":{"priceStep":"0.1","quantityStep":"0.00000001","minQuantity":"0.00001","maxQuantity":"10000000000","minNotional":"0.1","tradable":true}}]
-> tools/call venue_rules {"venue":"htx"}
<- [{"venue":"htx","symbol":"BTC/USDT","ok":true,"data":{"priceStep":"0.01","quantityStep":"0.000001","minNotional":"1","tradable":true}}]
-> tools/call venue_rules {"venue":"hyperliquid"}
<- [{"venue":"hyperliquid","symbol":"HYPE/USDC","ok":true,"data":{"priceStep":"0.000001","quantityStep":"0.01","minNotional":"10","assetId":10107,"tradable":true}}]
-> tools/call venue_rules {"venue":"okx"}
<- [{"venue":"okx","symbol":"BTC/USDT","ok":true,"data":{"priceStep":"0.1","quantityStep":"0.00000001","minQuantity":"0.00001","maxQuantity":"9999999999","tradable":true}}]
-> tools/call venue_rules {"venue":"bybit"}
<- [{"venue":"bybit","symbol":"BTC/USDT","ok":true,"data":{"priceStep":"0.1","quantityStep":"0.000001","minQuantity":"0.000001","maxQuantity":"210","minNotional":"5","tradable":true}}]
-> tools/call venue_rules {"venue":"bitget"}
<- [{"venue":"bitget","symbol":"BTC/USDT","ok":true,"data":{"priceStep":"0.01","quantityStep":"0.000001","minQuantity":"0","maxQuantity":"900000000000000000000","minNotional":"1","tradable":true}}]
-> tools/call venue_rules {"venue":"binance"}
<- [{"venue":"binance","symbol":"BTC/USDT","ok":true,"data":{"priceStep":"0.01","quantityStep":"0.00001","minQuantity":"0.00001000","maxQuantity":"9000.00000000","minNotional":"5.00000000","tradable":true}}]
-> tools/call preview {"venue":"binance","symbol":"BTC/USDT","side":"buy","price":"47627.59","quantity":"0.00042","lifetimeSeconds":60}
<- {"venue":"binance","symbol":"BTC/USDT","side":"buy","price":"47627.59","quantity":"0.00042","lifetimeSeconds":60,"postOnly":true,"notional":"20.0035878"}
-> tools/call place_expiring_order {"venue":"binance","symbol":"BTC/USDT","side":"buy","price":"47627.59","quantity":"0.00042","lifetimeSeconds":60}
<- {"dryRun":true,"plan":{"venue":"binance","symbol":"BTC/USDT","side":"buy","price":"47627.59","quantity":"0.00042","lifetimeSeconds":60,"postOnly":true,"notional":"20.0035878"}}
-> tools/call place_expiring_order {"venue":"binance","symbol":"BTC/USDT","side":"buy","price":"47627.59","quantity":"0.00042","lifetimeSeconds":60,"confirm":true}
<- {"dryRun":true,"plan":{"venue":"binance","symbol":"BTC/USDT","side":"buy","price":"47627.59","quantity":"0.00042","lifetimeSeconds":60,"postOnly":true,"notional":"20.0035878"}}
-> tools/call list_owned {}
<- []
-> tools/call expire {"confirm":true}
<- []
-> tools/call cancel_owned {"id":"11111111-1111-4111-8111-111111111111","confirm":true}
<- {"isError":true,"content":[{"type":"text","text":"No open owned order"}]}
-> tools/call place_expiring_order {"venue":"binance","symbol":"BTC/USDT","side":"buy","price":"100","quantity":"2","lifetimeSeconds":60,"confirm":true}
<- {"isError":true,"content":[{"type":"text","text":"Order exceeds $100"}]}
-> tools/call ticker {"venue":"unknown"}
<- {"isError":true,"content":[{"type":"text","text":"MCP error -32602: Input validation error: Invalid arguments for tool ticker: Invalid option: expected one of \"gateio\"|\"kucoin\"|\"coinbase\"|\"hyperliquid\"|\"kraken\"|\"htx\"|\"binance\"|\"bybit\"|\"okx\"|\"bitget\" at venue"}]}
-> tools/call place_expiring_order {"venue":"binance","symbol":"BTC/USDT","side":"buy","price":"12","quantity":"3","lifetimeSeconds":60,"apiKey":"forbidden"}
<- {"isError":true,"content":[{"type":"text","text":"MCP error -32602: Input validation error: Invalid arguments for tool place_expiring_order: Unrecognized key: \"apiKey\""}]}
-> tools/call nonexistent {}
<- {"isError":true,"content":[{"type":"text","text":"MCP error -32602: Tool nonexistent not found"}]}
stdin closed: {"code":0,"signal":null}
```

In the default MCP mode, even a placement call with `confirm: true` returns a dry-run plan and sends nothing to an exchange.

### Mocked order, expiry and cancellation

A second stdio session used `--live --confirm` with fake credentials and an in-process mock of the Binance API. Three orders were placed. The first had a two-second lifetime; the others lasted 120 seconds. A fourth order hit the open-order cap.

```text
-> tools/call place_expiring_order {"venue":"binance","symbol":"BTC/USDT","side":"buy","price":"12","quantity":"3","lifetimeSeconds":60}
<- {"isError":true,"content":[{"type":"text","text":"Live operation requires confirmation"}]}
-> tools/call place_expiring_order {"venue":"binance","symbol":"BTC/USDT","side":"buy","price":"12","quantity":"3","lifetimeSeconds":2,"confirm":true}
<- {"dryRun":false,"order":{"venue":"binance","symbol":"BTC/USDT","side":"buy","price":"12","quantity":"3","lifetimeSeconds":2,"postOnly":true,"notional":"36","id":"09cfc8b4-0f74-450c-8cc3-7a8032c1511a","createdAt":1798539599587,"expiresAt":1798539601587,"exchangeId":"101","status":"open"}}
-> tools/call place_expiring_order {"venue":"binance","symbol":"BTC/USDT","side":"buy","price":"12","quantity":"3","lifetimeSeconds":120,"confirm":true}
<- {"isError":true,"content":[{"type":"text","text":"Maximum 3 open orders"}]}
-> tools/call cancel_owned {"id":"11111111-1111-4111-8111-111111111111","confirm":true}
<- {"isError":true,"content":[{"type":"text","text":"No open owned order"}]}
-> tools/call cancel_owned {"id":"102","confirm":true}
<- {"isError":true,"content":[{"type":"text","text":"MCP error -32602: Input validation error: Invalid arguments for tool cancel_owned: Invalid UUID at id"}]}
-> tools/call cancel_owned {"id":"bcd0d4f5-1632-47ce-8d9b-45f5c1029ad1","confirm":true}
<- {"id":"bcd0d4f5-1632-47ce-8d9b-45f5c1029ad1","dryRun":false,"status":"cancelled"}
```

After the first order's deadline:

```text
-> tools/call list_owned {}
<- [{"id":"09cfc8b4-0f74-450c-8cc3-7a8032c1511a","venue":"binance","symbol":"BTC/USDT","side":"buy","price":"12","quantity":"3","postOnly":true,"lifetimeSeconds":2,"notional":"36","createdAt":1798539599587,"expiresAt":1798539601587,"exchangeId":"101","status":"cancelled"},{"id":"bcd0d4f5-1632-47ce-8d9b-45f5c1029ad1","venue":"binance","symbol":"BTC/USDT","side":"buy","price":"12","quantity":"3","postOnly":true,"lifetimeSeconds":120,"notional":"36","createdAt":1798539599594,"expiresAt":1798539719594,"exchangeId":"102","status":"cancelled"},{"id":"376936b9-0b67-4c28-8d6f-7f4a9e27e06f","venue":"binance","symbol":"BTC/USDT","side":"buy","price":"12","quantity":"3","postOnly":true,"lifetimeSeconds":120,"notional":"36","createdAt":1798539599596,"expiresAt":1798539719596,"exchangeId":"103","status":"open"}]
```

A default dry-run server opened on the same journal did not cancel the remaining order:

```text
-> tools/call cancel_owned {"id":"376936b9-0b67-4c28-8d6f-7f4a9e27e06f","confirm":true}
<- {"id":"376936b9-0b67-4c28-8d6f-7f4a9e27e06f","dryRun":true,"status":"would-cancel"}
```

A mocked live server with different fake credentials could not see or cancel it:

```text
<- {"protocolVersion":"2025-06-18","capabilities":{"tools":{"listChanged":true}},"serverInfo":{"name":"multi-exchange-expiring-order-mcp","version":"0.1.0"}}
-> tools/call list_owned {}
<- []
-> tools/call cancel_owned {"id":"376936b9-0b67-4c28-8d6f-7f4a9e27e06f","confirm":true}
<- {"isError":true,"content":[{"type":"text","text":"No open owned order"}]}
-> tools/call expire {"confirm":true}
<- []
```

In a separate mocked session, automatic expiry was disabled by the test harness and the test clock was advanced five seconds to exercise the explicit `expire` tool. Only the due order was cancelled; the 120-second order remained open.

```text
-> tools/call expire {"confirm":true}
<- [{"id":"91420e85-f2a8-4715-a0b8-6907d04d2e3a","dryRun":false,"status":"cancelled"}]
```

### Streamable HTTP

The same built server with `serve --http 0` accepted raw JSON-RPC POST requests on loopback:

```text
-> initialize {"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"raw-jsonrpc","version":"1"}}
<- {"protocolVersion":"2025-06-18","capabilities":{"tools":{"listChanged":true}},"serverInfo":{"name":"multi-exchange-expiring-order-mcp","version":"0.1.0"}}
notifications/initialized: HTTP 202
POST with Origin https://example.invalid: HTTP 403
GET /mcp: HTTP 405
POST /other: HTTP 404
-> tools/call ticker {"venue":"gateio"}
<- [{"venue":"gateio","symbol":"BTC/USDT","ok":true,"data":"48603"}]
-> tools/call ticker {"venue":"okx"}
<- [{"venue":"okx","symbol":"BTC/USDT","ok":true,"data":"48607.5"}]
-> tools/call order_book {"venue":"kucoin"}
<- [{"venue":"kucoin","symbol":"BTC/USDT","ok":true,"data":{"bids":[["48606.3","0.00606009"]],"asks":[["48606.4","0.27842171"]]}}]
-> tools/call place_expiring_order {"venue":"binance","symbol":"BTC/USDT","side":"buy","price":"12","quantity":"3","lifetimeSeconds":60,"confirm":true}
<- {"dryRun":true,"plan":{"venue":"binance","symbol":"BTC/USDT","side":"buy","price":"12","quantity":"3","lifetimeSeconds":60,"postOnly":true,"notional":"36"}}
-> tools/call ticker {"symbol":"bad"}
<- {"isError":true,"content":[{"type":"text","text":"MCP error -32602: Input validation error: Invalid arguments for tool ticker: Invalid string: must match pattern /^[A-Z0-9]{1,20}\\/(USD|USDC|USDT)$/ at symbol"}]}
SIGTERM: {"code":null,"signal":"SIGTERM"}
```

The HTTP process stopped and released its port after SIGTERM. All stdio sessions exited with code 0 when stdin closed.

## Verification

Run `npm run typecheck`, `npm run build`, `npm run lint` and `npm test`. Offline tests block external sockets and exercise the real SDK signing paths with ephemeral test material and mocked responses. MCP tests use loopback and child processes.

`npm run verify:package` packs and scans the archive, installs it in a temporary directory, and checks its executable, ESM imports and TypeScript declarations. It needs npm registry access and tar.

`npm run test:live` exits nonzero unless explicitly enabled. `RUN_LIVE_TESTS=1 npm run test:live` contacts all ten venues' public APIs and prints a PASS or FAIL per venue. It never authenticates or submits orders. Set `SANDBOX_ONLY=1` as well to restrict probes to separate sandbox hosts. Coinbase uses its Exchange sandbox in that mode. Unavailable sandboxes are reported as failures. Any failure gives a nonzero exit.

MIT licensed. See [LICENSE](LICENSE).
