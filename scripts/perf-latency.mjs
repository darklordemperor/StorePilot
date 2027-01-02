// Evaluate only after all stages finish, preserving the k6 workload and safety stops.
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";

const root = "output/performance";
const limitMs = 300;
const results = [];
const stages = process.env.CPR_STRESS_ONLY === "true" ? ["stress"] : ["load", "stress", "soak"];
for (const stage of stages) {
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
  function metric(name, count) {
    const row = lines.find(line => line.trimStart().startsWith(name + "."));
    assert.ok(row, "Missing " + name + " for " + stage);
    assert.equal(Number(row.match(/count=(\d+)/)?.[1]), count);
    const values = [...row.matchAll(/p\((95|99)\)=(\d+(?:\.\d+)?)(ns|µs|ms|s)(?=\s|$)/g)];
    const ms = Object.fromEntries(values.map(([,p,n,u]) => [p, Number(n) * {ns:1e-6,µs:0.001,ms:1,s:1000}[u]]));
    assert.ok(Number.isFinite(ms[95]) && ms[99] >= ms[95]);
    return ms;
  }
  const failed = lines.find(line => /^\s*http_req_failed\.+:/.test(line))?.match(/(\d+) out of (\d+)/);
  assert.ok(failed && Number(failed[2]) > 0);
  const errors = Number(failed[1]);
  const requests = Number(failed[2]);
  const http = metric("http_req_duration", requests);
  const checkout = metric("checkout_ms", sales.orders);
  results.push({
    stage, requests, sales: sales.orders, total: sales.total,
    p95Ms: http[95], p99Ms: http[99],
    checkoutP95: checkout[95], checkoutP99: checkout[99], errors, limitMs,
    pass: !errors && http[95] < limitMs && checkout[95] < limitMs && checkout[99] < 500,
  });
}
console.table(results);
writeFileSync(root + "/latency.json", JSON.stringify(results, null, 2) + "\n");
if (results.some((r) => !r.pass)) process.exitCode = 1;
