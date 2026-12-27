import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { id } from "./mock-plan.mjs";

// Fixed queries against the disposable fixture only. No user input is interpolated.
const store = id(1, 0);
const queries = {
  search: `SELECT id, name FROM "Product" WHERE "storeId"='${store}' AND name ILIKE '%Coffee%' ORDER BY "createdAt" DESC,id DESC LIMIT 20`,
  cursor: `SELECT id,"totalAmount" FROM "SalesOrder" WHERE "storeId"='${store}' AND ("createdAt",id)<(SELECT "createdAt",id FROM "SalesOrder" WHERE id='${id(7, 0, 42)}') ORDER BY "createdAt" DESC,id DESC LIMIT 50`,
  stock: `SELECT "productId",sum(quantity) FROM "InventoryStock" WHERE "productId" IN (SELECT id FROM "Product" WHERE "storeId"='${store}' ORDER BY id LIMIT 50) GROUP BY 1`,
  daily: `SELECT date,revenue,"orderCount" FROM "BusinessStatistic" WHERE "storeId"='${store}' ORDER BY date DESC LIMIT 30`,
};
export async function probe({ base, container, docker, profile, report, sql }) {
  const plans = {};
  for (const [name, q] of Object.entries(queries)) {
    const times = [];
    for (let i = 0; i <= 20; i++) {
      const [row] = await base.$queryRawUnsafe(
        "EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) " + q,
      );
      const plan = row["QUERY PLAN"][0];
      assert.ok(plan.Plan["Actual Rows"] > 0, name + " empty");
      if (i) times.push(plan["Execution Time"]);
      if (i === 20)
        plans[name] = { p95Ms: times.sort((a, b) => a - b)[18], plan };
    }
  }
  const [index] =
    await base.$queryRaw`SELECT sum(pg_indexes_size(relid))::text AS bytes FROM pg_stat_user_tables`;
  const result = {
    profile,
    plans,
    indexBytes: index.bytes,
    importMs: report.importMs,
    walBytes: report.walBytes,
    databaseBytes: report.databaseBytes,
    peakNodeKiB: process.resourceUsage().maxRSS,
    dbPeakBytes: docker(
      "exec",
      container,
      "sh",
      "-c",
      "cat /sys/fs/cgroup/memory.peak || cat /sys/fs/cgroup/memory/memory.max_usage_in_bytes",
    ),
    bytesWalPerOrder: Number(report.walBytes) / report.orders,
  };
  const save = () =>
    writeFileSync(
      "../output/performance/plans-" + profile + ".json",
      JSON.stringify(result, null, 2) + "\n",
    );
  save();
  const start = performance.now();
  docker("exec", container, "createdb", "-U", "postgres", "restore_check");
  docker(
    "exec",
    container,
    "sh",
    "-ec",
    "set -o pipefail; pg_dump -U postgres --no-owner perf_test | psql -Xq -v ON_ERROR_STOP=1 -U postgres restore_check >/dev/null",
  );
  result.restoreMs = Math.round(performance.now() - start);
  const copy = JSON.parse(
    docker(
      "exec",
      container,
      "psql",
      "-U",
      "postgres",
      "-d",
      "restore_check",
      "-Atc",
      "SELECT row_to_json(t) FROM (" + sql.trim().replace(/;$/, "") + ") t",
    ),
  );
  for (const key of Object.keys(copy))
    if (key !== "databaseBytes")
      assert.equal(copy[key], report[key], "Restore: " + key);
  result.restoredOrders = copy.orders;
  result.restoredViolations = copy.violations;
  save();
  console.log("Restore verified", copy.orders);
}
