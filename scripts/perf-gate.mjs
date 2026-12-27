import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import bundles from "./perf-bundle.cjs";

const directory = "output/performance/";
const smoke = readFileSync(directory + "smoke.txt", "utf8");
const stats = JSON.parse(smoke.trim().split("\n").at(-1));
assert.ok(
  stats.stage === "smoke" &&
    stats.exit === 0 &&
    stats.orders > 0 &&
    stats.orders === stats.distinct &&
    stats.total === stats.orders * 50 &&
    stats.movement === stats.orders &&
    stats.debit === stats.orders,
);
function trend(metric, point) {
  const line = smoke
    .split("\n")
    .find((s) => s.trimStart().startsWith(metric + "."));
  const value = line?.split(point + "=")[1]?.match(/^([\d.]+)(µs|ms|ns|s)\s/);
  assert.ok(value, metric + " " + point);
  return (
    Number(value[1]) * { s: 1000, ms: 1, µs: 0.001, ns: 0.000001 }[value[2]]
  );
}
const [, failures, total] = smoke.match(
  /http_req_failed\.+:.*?(\d+) out of (\d+)/,
);
const samples = JSON.parse(readFileSync(directory + "lighthouse.json", "utf8"));
assert.equal(samples.length, 3);
function median(key) {
  const data = samples.map((x) => x[key]);
  assert.ok(data.every(Number.isFinite));
  return data.sort((a, b) => a - b)[1];
}
const metrics = {
  p50: trend("http_req_duration", "med"),
  p95: trend("http_req_duration", "p(95)"),
  p99: trend("http_req_duration", "p(99)"),
  checkout: trend("checkout_ms", "p(95)"),
  dashboard: trend("dashboard_ms", "p(95)"),
  errors: Number(failures) / Number(total),
  score: median("score"),
  ttfb: median("ttfb"),
  cls: median("cls"),
  lcp: median("lcp"),
  ...Object.fromEntries(
    Object.entries(bundles).map(([page, b]) => [
      page === "dashboard" ? "bundle-dashboard" : page,
      b.gzip,
    ]),
  ),
};
const limits = {
  p50: 100,
  p95: 300,
  p99: 800,
  checkout: 500,
  dashboard: 500,
  errors: 0.001,
  score: 90,
  ttfb: 800,
  cls: 0.1,
  lcp: 2500,
  "bundle-dashboard": 75000,
  "dashboard/products": 80000,
  "dashboard/sales-orders": 85000,
  "dashboard/branch-performance": 75000,
};
function gate(values) {
  for (const [name, budget] of Object.entries(limits)) {
    const n = values[name];
    const pass =
      name === "score"
        ? n >= budget
        : ["ttfb", "cls", "lcp"].includes(name)
          ? n <= budget
          : n < budget;
    assert.ok(
      Number.isFinite(n) && n >= 0 && pass,
      name + " measured " + n + " budget " + budget,
    );
  }
}
console.log(metrics);
writeFileSync(
  directory + "budgets.json",
  JSON.stringify({ metrics, limits, bundles }, null, 2),
);
gate(metrics);
for (const key of Object.keys(limits)) {
  assert.throws(
    () => gate({ ...metrics, [key]: key === "score" ? 89 : limits[key] + 1 }),
    assert.AssertionError,
  );
}
console.log(
  "Rejected " + Object.keys(limits).length + " deliberate regressions",
);
if (process.argv.includes("--regression")) gate({ ...metrics, p95: 301 });
