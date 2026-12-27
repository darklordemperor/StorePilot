import {
  formatCurrency,
  formatDateTime,
} from "../nextjsfrontend/lib/dashboard-data.ts";
import assert from "node:assert/strict";
const instant = "2026-12-07T22:00:00Z";
const before = (amount, currency, timeZone) => [
  new Intl.NumberFormat("en-US", { style: "currency", currency }).format(
    amount,
  ),
  new Intl.DateTimeFormat("en-GB", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone,
  }).format(new Date(instant)),
];
const after = (amount, currency, timeZone) => [
  formatCurrency(amount, currency),
  formatDateTime(instant, timeZone),
];
const scenarios = [
  ["THB", "Asia/Bangkok"],
  ["USD", "UTC"],
  ["JPY", "Asia/Tokyo"],
];
function render(fn) {
  return Array.from({ length: 50 }, (_, i) =>
    fn(i + 0.75, ...scenarios[i % 3]),
  );
}
assert.deepEqual(render(before), render(after));
const times = { before: [], after: [] };
for (let round = 0; round < 120; round++) {
  const entries = Object.entries({ before, after });
  for (const [key, fn] of round % 2 ? entries.reverse() : entries) {
    const start = performance.now();
    render(fn);
    times[key].push(performance.now() - start);
  }
}
for (const [mode, t] of Object.entries(times)) {
  t.sort((a, b) => a - b);
  console.log(
    JSON.stringify({
      mode,
      rows: 50,
      samples: t.length,
      p50: t[59],
      p95: t[113],
    }),
  );
}
