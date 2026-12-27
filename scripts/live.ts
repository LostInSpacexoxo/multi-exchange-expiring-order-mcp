import { venues } from "../src/model.js";
import { defaultSymbol, market, reads, sandboxVenues } from "../src/venues.js";

if (process.env.RUN_LIVE_TESTS !== "1") {
  console.error("Public probes disabled. Set RUN_LIVE_TESTS=1 to enable them.");
  process.exit(1);
}
const sandbox = process.env.SANDBOX_ONLY === "1";
if (sandbox) console.log("Sandbox hosts only");
await Promise.all(
  venues.map(async (venue) => {
    const symbol = defaultSymbol(venue);
    let stage = "initialization";
    try {
      if (sandbox && !sandboxVenues.has(venue)) {
        stage = "no separate SDK sandbox configured";
        throw new Error();
      }
      const api = market(venue, symbol, undefined, sandbox);
      for (const kind of reads) {
        stage = kind;
        await api[kind]();
      }
      console.log(`${venue} PASS ${symbol} ticker, book, rules`);
    } catch {
      console.error(`${venue} FAIL ${symbol} (${stage})`);
      process.exitCode = 1;
    }
  }),
);
