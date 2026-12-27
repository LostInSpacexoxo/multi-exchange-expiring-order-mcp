import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { intercept, credentials, binanceRules } from "./wire.js";
import { Orders } from "../src/orders.js";

const input = {
  venue: "binance",
  symbol: "BTC/USDT",
  side: "buy",
  price: "100",
  quantity: "1",
  lifetimeSeconds: 20,
} as const;
const hour = 3600000;
function setup(t: test.TestContext) {
  const path = mkdtempSync(join(tmpdir(), "order-"));
  const file = join(path, "orders.sqlite");
  const auth = credentials("binance");
  process.env.BINANCE_API_KEY = auth.key;
  process.env.BINANCE_API_SECRET = auth.secret;
  let now = Date.now(),
    next = 10,
    fail = false;
  t.mock.method(Date, "now", () => now);
  const calls: string[] = [];
  intercept((r) => {
    if (r.method === "get") return binanceRules;
    calls.push(r.method!);
    if (fail) throw Error(auth.key);
    if (r.method === "delete")
      return { orderId: Number(new URL(r.url!).searchParams.get("orderId")) };
    return { orderId: ++next, status: "NEW" };
  });
  const orders = new Orders({ file, live: true });
  t.after(() => {
    orders.close();
    rmSync(path, { recursive: true, force: true });
  });
  return {
    orders,
    file,
    calls,
    auth,
    advance: (ms: number) => (now += ms),
    setFail: (value: boolean) => (fail = value),
  };
}
test("dry default, explicit confirmation, credentials and rule checks", async (t) => {
  const { orders, file, calls } = setup(t);
  const dry = new Orders({ file });
  assert.equal((await dry.place(input, true)).dryRun, true);
  dry.close();
  await assert.rejects(orders.place(input), /confirm/);
  await assert.rejects(
    orders.place({ ...input, quantity: "0.0909" }, true),
    /increment/,
  );
  delete process.env.BINANCE_API_KEY;
  await assert.rejects(orders.place(input, true), /credentials/);
  assert.deepEqual(calls, []);
  assert.deepEqual(orders.list(), []);
});
test("restart, exact deadline, same credentials, cancel once and only by local ID", async (t) => {
  const { orders, file, calls, auth, advance } = setup(t);
  const result = await orders.place(input, true);
  assert.ok(!result.dryRun);
  const second = new Orders({ file, live: true });
  t.after(() => second.close());
  assert.deepEqual(second.list(), [result.order]);
  await assert.rejects(second.cancelOwned("11", true));
  await assert.rejects(second.cancelOwned(result.order.id), /confirm/);
  await assert.rejects(second.expire(), /confirm/);
  advance(19999);
  assert.deepEqual(await second.expire(true), []);
  advance(1);
  process.env.BINANCE_API_SECRET = credentials("binance").secret;
  assert.deepEqual(second.list(), []);
  assert.deepEqual(await second.expire(true), []);
  await assert.rejects(second.cancelOwned(result.order.id, true));
  process.env.BINANCE_API_SECRET = auth.secret;
  const dry = new Orders({ file });
  assert.equal((await dry.expire())[0]?.dryRun, true);
  dry.close();
  await Promise.all([second.expire(true), orders.expire(true)]);
  assert.deepEqual(calls, ["post", "delete"]);
  assert.equal(orders.list()[0]?.status, "cancelled");
  await assert.rejects(orders.cancelOwned(result.order.id, true));
});
test("journal tampering cannot redirect cancellation", async (t) => {
  const { orders, file, calls, advance } = setup(t);
  await orders.place(input, true);
  const db = new DatabaseSync(file);
  db.exec("UPDATE orders SET exchangeId='12'");
  db.close();
  advance(hour);
  assert.deepEqual(await orders.expire(true), []);
  assert.deepEqual(calls, ["post"]);
});
test("open limit includes concurrent reservations from other connections", async (t) => {
  const { orders, file, calls } = setup(t);
  const other = new Orders({ file, live: true });
  t.after(() => other.close());
  const results = await Promise.allSettled(
    [orders, other, orders, other].map((o) =>
      o.place({ ...input, price: "5" }, true),
    ),
  );
  assert.equal(results.filter((x) => x.status === "rejected").length, 1);
  assert.equal(calls.length, 3);
});
test("rolling limits count cancelled notional across hourly and daily boundaries", async (t) => {
  const { orders, advance } = setup(t);
  for (let i = 0; i < 2; i++) {
    for (const price of ["100", "100", "50"]) {
      const result = await orders.place({ ...input, price }, true);
      assert.ok(!result.dryRun);
      await orders.cancelOwned(result.order.id, true);
    }
    await assert.rejects(orders.place(input, true), /250/);
    advance(hour);
  }
  await assert.rejects(orders.place(input, true), /500/);
  advance(22 * hour);
  await orders.place(input, true);
});
test("uncertain submissions consume capacity and cancellation failures retry", async (t) => {
  const { orders, setFail, advance } = setup(t);
  setFail(true);
  await assert.rejects(orders.place(input, true), /uncertain/);
  assert.equal(orders.list()[0]?.status, "pending");
  setFail(false);
  await orders.place(input, true);
  await assert.rejects(orders.place(input, true), /250/);
  advance(hour);
  setFail(true);
  assert.equal((await orders.expire(true))[0]?.status, "retry");
  setFail(false);
  assert.equal((await orders.expire(true))[0]?.status, "cancelled");
});
test("a late fill is reconciled only from the same exchange ID", async (t) => {
  const { orders, advance } = setup(t);
  await orders.place(input, true);
  advance(hour);
  let orderId = 12;
  intercept((r) => {
    if (r.method === "delete") throw Error("already closed");
    return { orderId, status: "FILLED" };
  });
  assert.equal((await orders.expire(true))[0]?.status, "retry");
  orderId = 11;
  assert.equal((await orders.expire(true))[0]?.status, "filled");
  assert.deepEqual(await orders.expire(true), []);
});
test("live mode refuses disposable journals", () => {
  assert.throws(
    () => new Orders({ file: ":memory:", live: true }),
    /persistent/,
  );
});
