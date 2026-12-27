# Client-side order expiry, v0.1.0

## Goal

Offer keyless market reads and guarded, short-lived limit orders from one ESM library, CLI and MCP server across the ten requested SDKs.

## Decisions

- Use strict TypeScript, Node SQLite, the official MCP transports and the SDKs' own REST and signing paths. Scope live trading to USD, USDC and USDT quoted spot pairs with exact decimal validation.
- Keep dry runs local. Require live mode, explicit confirmation and environment credentials for mutations. Reserve capacity transactionally before submission. Keep ambiguous outcomes reserved for manual review.
- Bind each accepted exchange ID to a generated journal ID, venue, instrument and credential-keyed HMAC. Only cancel by that binding. Use a confirmed server sweeper or an explicit expiry command. Lifetime is a local deadline, with no exchange-side expiry guarantee.
- Require durable storage for live orders. Reconcile asynchronous or failed cancellations by querying the exact order ID. Keep unconfirmed results open for retry.
- Isolate public read failures and expose sanitized errors. Bind optional HTTP to loopback.

## Acceptance criteria

All ten venues support ticker, book, rules and attributed order operations. Enforce $100 per order, rolling $250 hourly and $500 daily limits, and three open orders per journal. Expiry skips future and foreign orders. No secrets in tools, journal or package. Document Hyperliquid fees and operational limits.

## Test plan

Exercise offline SDK fixtures, signing attribution, persistence, deadlines, guard boundaries, CLI and actual MCP sessions over both transports. Run typecheck, build, lint, offline tests, isolated tarball checks and both live-test gate cases. Live probes are public reads only and subject to the no-production rule.
