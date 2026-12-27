// Evaluate only after all stages finish, preserving the k6 workload and safety stops.
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";

const root = "output/performance";
const limitMs = 300;
const results = [];
for (const stage of ["load", "stress", "soak"]) {
  const lines = readFileSync(root + "/" + stage + ".txt", "utf8")
    .trim()
    .split(/\r?\n/);
  const sales = JSON.parse(lines.at(-1));
  assert.equal(sales.stage, stage);
  assert.equal(sales.exit, 0);
  assert.ok(sales.orders > 0 && sales.mismatches === 0);
  for (const key of ["confirmed", "debit", "movement", "distinct"]) {
    assert.equal(sales[key], sales.orders);
  }
  assert.equal(sales.total, sales.orders * 50);
  const row = lines.find((line) => /^\s*http_req_duration\.+:/.test(line));
  const match = row?.match(/p\(95\)=(\d+(?:\.\d+)?)(ns|µs|ms|s)\s/);
  assert.ok(match, "Missing p95 for " + stage);
  const p95Ms =
    Number(match[1]) * { ns: 1e-6, µs: 0.001, ms: 1, s: 1000 }[match[2]];
  results.push({ stage, p95Ms, limitMs, pass: p95Ms < limitMs });
}
console.table(results);
writeFileSync(root + "/latency.json", JSON.stringify(results, null, 2) + "\n");
if (results.some((r) => !r.pass)) process.exitCode = 1;
