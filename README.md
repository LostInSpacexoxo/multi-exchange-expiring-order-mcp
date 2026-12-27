# multi-exchange-expiring-order-mcp

A dry-run-first MCP server, CLI and typed ESM library for client-side good-till-time spot limits. Version 0.1.0.

**Hyperliquid disclosure** — The Hyperliquid SDK can set referral code `SIEBLY` and may approve and charge a **0.1% builder fee**. A main-wallet signer can trigger an approval transaction. Review the SDK behavior before enabling live orders. The CLI repeats this warning on stderr with `--live`.

This independent project uses Siebly SDKs for typed exchange requests, venue-specific signing, broker headers and order identifiers, and Hyperliquid builder and referral handling. The adapters leave SDK attribution intact.

**Expiry runs on your machine.** Keep a confirmed server running or schedule confirmed `expire` calls against the same SQLite file. The CLI's `place` command returns after submission. A stopped process, clock error, lost connectivity, missing credentials or an exchange outage can leave a limit resting past its deadline. Orders can fill before cancellation, including during an outage.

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
| gateio | gateio-api | BTC/USDT | GATEIO |
| kucoin | kucoin-api | BTC/USDT | KUCOIN |
| coinbase | coinbase-api | BTC/USD | COINBASE |
| hyperliquid | @siebly/hyperliquid-api | HYPE/USDC | HYPERLIQUID |
| kraken | @siebly/kraken-api | BTC/USD | KRAKEN |
| htx | @siebly/htx-api | BTC/USDT | HTX |
| binance | binance | BTC/USDT | BINANCE |
| bybit | bybit-api | BTC/USDT | BYBIT |
| okx | okx-api | BTC/USDT | OKX |
| bitget | bitget-api | BTC/USDT | BITGET |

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

## Verification

Run `npm run typecheck`, `npm run build`, `npm run lint` and `npm test`. Offline tests block external sockets and exercise the real SDK signing paths with ephemeral test material and mocked responses. MCP tests use loopback and child processes.

`npm run verify:package` packs and scans the archive, installs it in a temporary directory, and checks its executable, ESM imports and TypeScript declarations. It needs npm registry access and tar.

`npm run test:live` exits nonzero unless explicitly enabled. `RUN_LIVE_TESTS=1 npm run test:live` contacts all ten venues' public APIs and prints a PASS or FAIL per venue. It never authenticates or submits orders. Set `SANDBOX_ONLY=1` as well to restrict probes to separate sandbox hosts. Coinbase uses its Exchange sandbox in that mode. Unavailable sandboxes are reported as failures. Any failure gives a nonzero exit.

MIT licensed. See [LICENSE](LICENSE).
