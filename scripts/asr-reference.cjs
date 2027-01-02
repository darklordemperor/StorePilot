const assert = require("node:assert/strict");
const lines = require("node:fs").readFileSync(
  "output/performance/load.txt",
  "utf8",
);
const checkout = lines
  .split("\n")
  .find((l) => l.trimStart().startsWith("checkout_ms."));
assert.match(lines, /http_req_failed\.+:\s+0(?:\.0+)?%\s+0 out of [1-9]/);
const [, value, unit] = checkout.match(
  /p\(95\)=(\d+(?:\.\d+)?)(ns|µs|ms|s)(?=\s|$)/,
);
const p95 = Number(value) * { ns: 1e-6, µs: 0.001, ms: 1, s: 1000 }[unit];
console.log("Checkout reference", 46.63, "observed", p95);
assert(p95 <= 46.63 * 1.1);
