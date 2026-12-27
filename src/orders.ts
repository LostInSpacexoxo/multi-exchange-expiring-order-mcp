import { createHmac, randomUUID } from "node:crypto";
import { existsSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  check,
  Money,
  OrderError,
  preview,
  validateRules,
  type Order,
  type Plan,
  type Venue,
} from "./model.js";
import { market, type Credentials } from "./venues.js";

export const disclosure =
  "Hyperliquid SDK uses referral code SIEBLY and may approve and charge a 0.1% builder fee.";
export interface Options {
  live?: boolean;
  file?: string;
}
export interface Entry extends Plan {
  id: string;
  createdAt: number;
  expiresAt: number;
  exchangeId: string | null;
  status: "pending" | "open" | "filled" | "cancelled";
}
interface Row extends Entry {
  assetId: number | null;
  proof: string;
}
export type Placement =
  { dryRun: true; plan: Plan } | { dryRun: false; order: Entry };
export interface Cancellation {
  id: string;
  dryRun: boolean;
  status: "would-cancel" | "filled" | "cancelled" | "retry" | "busy";
}

function credentials(venue: Venue): Credentials | undefined {
  const prefix = venue.toUpperCase();
  const env = (name: string) => process.env[prefix + "_" + name]?.trim();
  if (venue === "hyperliquid") {
    const secret = env("PRIVATE_KEY");
    return secret && /^(0x)?[a-fA-F0-9]{64}$/.test(secret)
      ? { key: "", secret }
      : undefined;
  }
  const key = env("API_KEY"),
    secret = env("API_SECRET");
  if (!key || !secret) return;
  if (venue === "htx") {
    const account = env("ACCOUNT_ID");
    return account && /^\d+$/.test(account)
      ? { key, secret, account }
      : undefined;
  }
  if (["kucoin", "okx", "bitget"].includes(venue)) {
    const pass = env("API_PASSPHRASE");
    return pass ? { key, secret, pass } : undefined;
  }
  return { key, secret };
}

// Any change to the credentials, cancellation target or deadline invalidates the binding.
function sign(auth: Credentials, row: Row) {
  return createHmac("sha256", auth.secret)
    .update(
      JSON.stringify([
        auth.key,
        auth.pass,
        auth.account,
        row.id,
        row.venue,
        row.symbol,
        row.side,
        row.price,
        row.quantity,
        row.postOnly,
        row.lifetimeSeconds,
        row.notional,
        row.createdAt,
        row.expiresAt,
        row.exchangeId,
        row.assetId,
        row.status,
      ]),
    )
    .digest("hex");
}
function entry(row: Row): Entry {
  const { proof, assetId, ...order } = row;
  void proof;
  void assetId;
  return order;
}
const hour = 3600000;

export class Orders {
  readonly #db: DatabaseSync;
  readonly #live: boolean;
  constructor(options: Options = {}) {
    this.#live = options.live === true;
    const defaultFile = join(homedir(), ".expiring-orders", "journal.sqlite");
    // A first dry run should work even without a writable home directory.
    const file =
      options.file ??
      (this.#live || existsSync(defaultFile) ? defaultFile : ":memory:");
    check(
      !this.#live ||
        (file.length > 0 && file !== ":memory:" && !file.startsWith("file:")),
      "Live orders require a persistent journal",
    );
    if (file !== ":memory:")
      mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    this.#db = new DatabaseSync(file);
    this.#db.exec(`
 PRAGMA busy_timeout=5000;
 PRAGMA journal_mode=WAL;
 PRAGMA synchronous=FULL;
 CREATE TABLE IF NOT EXISTS orders(
 id TEXT PRIMARY KEY, venue TEXT NOT NULL, symbol TEXT NOT NULL, side TEXT NOT NULL,
 price TEXT NOT NULL, quantity TEXT NOT NULL, postOnly INTEGER NOT NULL,
 lifetimeSeconds INTEGER NOT NULL, notional TEXT NOT NULL,
 createdAt INTEGER NOT NULL, expiresAt INTEGER NOT NULL,
 exchangeId TEXT, assetId INTEGER, status TEXT NOT NULL, proof TEXT NOT NULL,
 leaseUntil INTEGER NOT NULL DEFAULT 0
 ) STRICT;
 CREATE INDEX IF NOT EXISTS recent ON orders(createdAt);
 CREATE INDEX IF NOT EXISTS due ON orders(status,expiresAt);`);
  }
  close() {
    this.#db.close();
  }
  #authorize(confirm: boolean) {
    if (this.#live)
      check(confirm === true, "Live operation requires confirmation");
  }
  #owned(dueOnly = false, id?: string) {
    const filter =
      id !== undefined
        ? "WHERE id=?"
        : dueOnly
          ? "WHERE status='open' AND expiresAt<=?"
          : "";
    const rows = this.#db
      .prepare(
        `SELECT id,venue,symbol,side,price,quantity,postOnly,lifetimeSeconds,notional,
         createdAt,expiresAt,exchangeId,assetId,status,proof FROM orders
         ${filter} ORDER BY createdAt,rowid`,
      )
      .all(...(filter ? [id ?? Date.now()] : []));
    return rows.flatMap((record) => {
      const row = {
        ...record,
        postOnly: record.postOnly === 1,
      } as unknown as Row;
      const auth = credentials(row.venue);
      if (!auth || sign(auth, row) !== row.proof) return [];
      return [{ row, auth }];
    });
  }
  list(): Entry[] {
    return this.#owned().map(({ row }) => entry(row));
  }
  #reserve(plan: Plan, auth: Credentials, assetId?: number) {
    const db = this.#db;
    db.exec("BEGIN IMMEDIATE");
    try {
      const now = Date.now();
      const count = db
        .prepare(
          "SELECT count(*) AS n FROM orders WHERE status IN ('open','pending')",
        )
        .get();
      check(Number(count?.n) < 3, "Maximum 3 open orders");
      const recent = db
        .prepare("SELECT createdAt,notional FROM orders WHERE createdAt>?")
        .all(now - 24 * hour);
      let daily = new Money(plan.notional),
        hourly = daily;
      for (const item of recent) {
        daily = daily.plus(String(item.notional));
        if (Number(item.createdAt) > now - hour)
          hourly = hourly.plus(String(item.notional));
      }
      check(hourly.lte(250), "Rolling $250 hourly cap");
      check(daily.lte(500), "Rolling $500 daily cap");
      const row: Row = {
        ...plan,
        id: randomUUID(),
        createdAt: now,
        expiresAt: now + plan.lifetimeSeconds * 1000,
        exchangeId: null,
        assetId: assetId ?? null,
        status: "pending",
        proof: "",
      };
      row.proof = sign(auth, row);
      db.prepare(
        `INSERT INTO orders(id,venue,symbol,side,price,quantity,postOnly,lifetimeSeconds,notional,createdAt,expiresAt,exchangeId,assetId,status,proof)
 VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      ).run(
        row.id,
        row.venue,
        row.symbol,
        row.side,
        row.price,
        row.quantity,
        +row.postOnly,
        row.lifetimeSeconds,
        row.notional,
        row.createdAt,
        row.expiresAt,
        null,
        row.assetId,
        row.status,
        row.proof,
      );
      db.exec("COMMIT");
      return row;
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }
  #save(row: Row, auth: Credentials) {
    const result = this.#db
      .prepare(
        "UPDATE orders SET exchangeId=?,status=?,proof=?,leaseUntil=0 WHERE id=? AND proof=?",
      )
      .run(row.exchangeId, row.status, sign(auth, row), row.id, row.proof);
    check(result.changes === 1, "Journal entry changed");
  }
  async place(input: Order, confirm = false): Promise<Placement> {
    const plan = preview(input);
    if (!this.#live) return { dryRun: true, plan };
    this.#authorize(confirm);
    const auth = credentials(plan.venue);
    check(auth, "Missing venue credentials");
    let rules, client;
    try {
      rules = await market(plan.venue, plan.symbol).rules();
      client = market(plan.venue, plan.symbol, auth);
    } catch {
      throw new OrderError("Cannot load venue rules or initialize client");
    }
    validateRules(plan, rules);
    const row = this.#reserve(plan, auth, rules.assetId);
    try {
      const result = await client.submit(plan, rules.assetId);
      row.exchangeId = result.id;
      row.status = result.filled ? "filled" : "open";
      this.#save(row, auth);
      return { dryRun: false, order: entry(row) };
    } catch {
      throw new OrderError(
        "Submission uncertain, check venue before retrying. Journal ID " +
          row.id,
      );
    }
  }
  async #cancel({
    row,
    auth,
  }: {
    row: Row;
    auth: Credentials;
  }): Promise<Cancellation> {
    const { id, exchangeId, assetId } = row;
    check(row.status === "open" && exchangeId, "No open owned order");
    if (!this.#live) return { id, dryRun: true, status: "would-cancel" };
    const now = Date.now();
    const claim = this.#db
      .prepare(
        "UPDATE orders SET leaseUntil=? WHERE id=? AND proof=? AND status='open' AND leaseUntil<=?",
      )
      .run(now + 60000, id, row.proof, now);
    if (!claim.changes) return { id, dryRun: false, status: "busy" };
    try {
      const api = market(row.venue, row.symbol, auth);
      // Some venues only acknowledge receipt of a cancel request. A lost
      // response can also mean the order filled before we asked to cancel.
      const acknowledged = await api
        .cancel(exchangeId, assetId ?? undefined)
        .then(
          () => true,
          () => false,
        );
      row.status =
        acknowledged && !api.asynchronousCancel
          ? "cancelled"
          : await api.terminal(exchangeId);
      this.#save(row, auth);
      return { id, dryRun: false, status: row.status };
    } catch {
      this.#db
        .prepare("UPDATE orders SET leaseUntil=0 WHERE id=? AND proof=?")
        .run(id, row.proof);
      return { id, dryRun: false, status: "retry" };
    }
  }
  async cancelOwned(id: string, confirm = false) {
    this.#authorize(confirm);
    check(
      typeof id === "string" && id.length === 36,
      "Expected a local journal ID",
    );
    const owned = this.#owned(false, id)[0];
    check(owned, "No open owned order");
    return this.#cancel(owned);
  }
  async expire(confirm = false) {
    this.#authorize(confirm);
    return Promise.all(this.#owned(true).map((order) => this.#cancel(order)));
  }
}
