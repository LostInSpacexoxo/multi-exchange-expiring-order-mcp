import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { createInterface } from "node:readline";
import test from "node:test";
import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const args = [
  "--import",
  "./test/offline.mjs",
  "--import",
  "tsx",
  "src/cli.ts",
  "--db",
  ":memory:",
];
const input = {
  venue: "binance",
  symbol: "BTC/USDT",
  side: "buy",
  price: "12",
  quantity: "3",
  lifetimeSeconds: 60,
};
const env = { PATH: process.env.PATH ?? "" };
const run = (...options: string[]) =>
  spawnSync(process.execPath, [...args, ...options], { encoding: "utf8", env });
test("CLI emits JSON and protects live execution", () => {
  const flags = [
    "--venue",
    "binance",
    "--symbol",
    "BTC/USDT",
    "--side",
    "buy",
    "--price",
    "12",
    "--quantity",
    "3",
    "--lifetime",
    "60",
  ];
  const read = run("preview", ...flags);
  assert.equal(JSON.parse(read.stdout).notional, "36");
  const dry = JSON.parse(run("place", ...flags, "--limit").stdout);
  assert.equal(dry.dryRun, true);
  assert.equal(dry.plan.postOnly, false);
  const missing = run("place", ...flags, "--live");
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /SIEBLY.*0.1%/);
  assert.match(missing.stderr, /--confirm/);
  assert.equal(run("place", ...flags, "--api-key", "forbidden").status, 1);
  assert.deepEqual(JSON.parse(run("expire").stdout), []);
  assert.equal(run("expire", "--id", "invalid").status, 1);
  assert.deepEqual(JSON.parse(run("list").stdout), []);
  assert.equal(run("cancel-owned", "--id", "123").status, 1);
});

async function exercise(client: Client) {
  assert.equal(client.getServerVersion()?.version, "0.1.0");
  const { tools } = await client.listTools();
  assert.equal(tools.length, 8);
  for (const tool of tools) {
    const writes = ["place_expiring_order", "expire", "cancel_owned"].includes(
      tool.name,
    );
    assert.equal(tool.annotations?.readOnlyHint, !writes);
    assert.equal(tool.annotations?.destructiveHint, writes);
    assert.doesNotMatch(
      JSON.stringify(tool.inputSchema),
      /api.?key|secret|passphrase/i,
    );
  }
  const preview = await client.callTool({ name: "preview", arguments: input });
  assert.deepEqual(preview.structuredContent, {
    result: { ...input, postOnly: true, notional: "36" },
  });
  const place = await client.callTool({
    name: "place_expiring_order",
    arguments: { ...input, confirm: true },
  });
  assert.deepEqual(place.structuredContent, {
    result: {
      dryRun: true,
      plan: { ...input, postOnly: true, notional: "36" },
    },
  });
  const invalid = await client.callTool({
    name: "place_expiring_order",
    arguments: { ...input, apiKey: "forbidden" },
  });
  assert.equal(invalid.isError, true);
  for (const name of ["list_owned", "expire"]) {
    const response = await client.callTool({ name, arguments: {} });
    assert.deepEqual(response.structuredContent, { result: [] });
  }
}
test(
  "real stdio JSON-RPC initialize, list and call",
  { timeout: 15000 },
  async (t) => {
    const client = new Client({ name: "offline", version: "1" });
    const transport = new StdioClientTransport({
      command: process.execPath,
      args,
      env,
    });
    t.after(() => client.close());
    await client.connect(transport);
    await exercise(client);
  },
);
test(
  "real Streamable HTTP JSON-RPC initialize, list and call",
  { timeout: 15000 },
  async (t) => {
    const child = spawn(process.execPath, [...args, "--http", "0"], { env });
    t.after(() => {
      child.kill();
    });
    const lines = createInterface({ input: child.stderr });
    let url: URL | undefined;
    for await (const line of lines) {
      if (line.startsWith("Listening on ")) {
        url = new URL(line.slice("Listening on ".length));
        break;
      }
    }
    assert.ok(url);
    const client = new Client({ name: "offline", version: "1" });
    t.after(() => client.close());
    await client.connect(new StreamableHTTPClientTransport(url));
    await exercise(client);
    const response = await fetch(url, {
      method: "POST",
      headers: { Origin: "https://example.invalid" },
    });
    assert.equal(response.status, 403);
  },
);

test(
  "confirmed server automatically expires a simulated order over stdio",
  { timeout: 15000 },
  async (t) => {
    const dir = mkdtempSync(join(tmpdir(), "session-"));
    const client = new Client({ name: "offline", version: "1" });
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [
        "--import",
        "./test/session-fixtures.mjs",
        ...args.slice(0, -1),
        join(dir, "journal.sqlite"),
        "--live",
        "--confirm",
      ],
      env,
      stderr: "pipe",
    });
    t.after(async () => {
      await client.close();
      rmSync(dir, { recursive: true, force: true });
    });
    await client.connect(transport);
    const name = "place_expiring_order";
    const unconfirmed = await client.callTool({ name, arguments: input });
    assert.equal(unconfirmed.isError, true);
    const placed = await client.callTool({
      name,
      arguments: { ...input, confirm: true, lifetimeSeconds: 1 },
    });
    assert.ok(!placed.isError);
    const status = async () => {
      const entries = await client.callTool({
        name: "list_owned",
        arguments: {},
      });
      const { result } = entries.structuredContent as {
        result: { status: string }[];
      };
      assert.equal(result.length, 1);
      return result[0]?.status;
    };
    assert.equal(await status(), "open");
    for (let i = 0; i < 30; i++) {
      await delay(100);
      if ((await status()) === "cancelled") return;
    }
    assert.fail("Deadline elapsed without cancellation");
  },
);
