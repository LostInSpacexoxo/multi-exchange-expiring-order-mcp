import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const cwd = mkdtempSync(join(tmpdir(), "order-package-"));
const run = (bin, args) =>
  execFileSync(bin, args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "inherit"],
  });
const npm = (...args) => run("npm", args);
const name = "multi-exchange-expiring-order-mcp";
try {
  execFileSync("npm", ["pack", "--pack-destination", cwd, "--silent"], {
    stdio: "inherit",
  });
  const archive = name + "-0.1.0.tgz";
  const files = run("tar", ["-tzf", archive]).trim().split("\n");
  const forbidden = [
    /\/(?:home|Users|workspace|private|tmp|root)\//i,
    /[a-z]:[\\/]+users[\\/]/i,
    /-----BEGIN [^-]*PRIVATE KEY-----/,
    /(?:AKIA|ASIA)[A-Z0-9]{16}|(?:gh[pousr]_|github_pat_|npm_)[\w-]{25,}/,
    /(?:password|private_?key|token|api_?(?:key|secret|passphrase))["']?\s*[:=]\s*["'][^"'\n]{8,}["']/i,
    /(?:0x)?\b[\da-f]{64}\b/i,
    /https?:\/\/[^/\s]+:[^/\s]+@/i,
  ];
  for (const file of files) {
    assert.match(
      file,
      /^package\/(?:LICENSE|README\.md|package\.json|dist\/[\w-]+(?:\.js|\.d\.ts))$/,
    );
    const content = run("tar", ["-xOzf", archive, file]);
    assert(
      !forbidden.some((pattern) => pattern.test(content)),
      `Possible secret or private path in ${file}`,
    );
  }
  console.log("PASS tarball contents and secret scan");
  writeFileSync(
    join(cwd, "package.json"),
    JSON.stringify({
      name: "isolated-consumer",
      type: "module",
      private: true,
    }),
  );
  npm(
    "install",
    "--ignore-scripts",
    "--no-audit",
    "--no-fund",
    "./" + archive,
    "typescript@5",
    "@types/node@22",
  );
  const cli = join(cwd, "node_modules", ".bin", name);
  const order = {
    venue: "binance",
    symbol: "BTC/USDT",
    side: "buy",
    price: "12",
    quantity: "2",
    lifetimeSeconds: 60,
  };
  const output = run(cli, [
    "preview",
    "--venue",
    order.venue,
    "--symbol",
    order.symbol,
    "--side",
    order.side,
    "--price",
    order.price,
    "--quantity",
    order.quantity,
    "--lifetime",
    "60",
  ]);
  assert.equal(JSON.parse(output).notional, "24");
  console.log("PASS installed CLI");
  run(process.execPath, [
    "--input-type=module",
    "-e",
    `
 import {Orders,preview,venues} from '${name}'
 const orders=new Orders({file:':memory:'})
 if(venues.length!==10||!(await orders.place(${JSON.stringify(order)})).dryRun||preview(${JSON.stringify(order)}).notional!=='24')throw Error()
 orders.close()
 `,
  ]);
  console.log("PASS ESM import and dry placement");
  writeFileSync(
    join(cwd, "consumer.ts"),
    `
 import {Orders, preview, type Plan, type Order, type Placement} from '${name}'
 const input: Order = ${JSON.stringify(order)}
 const plan: Plan = preview(input)
 const result: Promise<Placement> = new Orders().place(input)
 // @ts-expect-error invalid venue must fail compilation
 preview({...input,venue:'unknown'})
 `,
  );
  run(join(cwd, "node_modules", ".bin", "tsc"), [
    "--strict",
    "--target",
    "ES2023",
    "--module",
    "NodeNext",
    "--noEmit",
    "consumer.ts",
  ]);
  console.log("PASS TypeScript consumer");
} finally {
  rmSync(cwd, { recursive: true, force: true });
}
