// Run only against a disposable perf-run database, never a URL supplied by a caller.
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
const docker = (...args) =>
  execFileSync("docker", args, { encoding: "utf8" }).trim();
const { id, secret } = JSON.parse(
  readFileSync(join(tmpdir(), "storepilot-perf-local.json"), "utf8"),
);
assert.match(id, /^[a-f0-9]{64}$/);
assert.equal(
  docker("inspect", "-f", '{{index .Config.Labels "storepilot.perf"}}', id),
  "isolated",
);
const network = "sp-" + randomUUID();
const stages = process.argv.slice(2);
assert.ok(
  stages.length &&
    stages.every((s) =>
      ["smoke", "normal", "load", "stress", "spike", "soak"].includes(s),
    ),
);
const query = (sql) =>
  docker("exec", id, "psql", "-U", "postgres", "-d", "perf_test", "-Atc", sql);
const balances = () => query('SELECT sum(quantity) FROM "InventoryStock"');
const ledger = () =>
  query(
    "SELECT coalesce(sum(quantity),0) FROM \"StockMovement\" WHERE type='SALE'",
  );
const out = "output/performance";
mkdirSync(out, { recursive: true });
let server;
docker("network", "create", "--internal", network);
try {
  docker("network", "connect", "--alias", "db", network, id);
  server = docker(
    "run",
    "-d",
    "--network",
    network,
    "--network-alias",
    "api",
    "--cpus=2",
    "--memory=512m",
    "--log-opt",
    "max-size=10m",
    "-e",
    "DATABASE_URL=postgresql://postgres:" + secret + "@db:5432/perf_test",
    "-e",
    "JWT_SECRET=" + randomUUID(),
    "-e",
    "THROTTLE_DISABLED=true",
    "-e",
    "PORT=3001",
    process.env.PERF_IMAGE || "storepilot-perf:api",
    "node",
    "dist/src/main.js",
  );
  for (let i = 0; i < 90; i++) {
    if (
      spawnSync("docker", [
        "exec",
        server,
        "node",
        "-e",
        "fetch('http://127.0.0.1:3001/api/health').then(r=>process.exit(r.ok?0:1))",
      ]).status === 0
    )
      break;
    if (
      i === 89 ||
      docker("inspect", "-f", "{{.State.Running}}", server) !== "true"
    )
      throw Error("API unavailable");
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  for (const stage of stages) {
    const run = randomUUID().slice(0, 23);
    const stock = Number(balances()),
      sold = Number(ledger());
    console.log(new Date().toISOString(), stage, "started");
    const result = spawnSync(
      "docker",
      [
        "run",
        "--rm",
        "--network",
        network,
        "-i",
        "grafana/k6:1.0.0",
        "run",
        "--quiet",
        "--no-color",
        "-e",
        "PROFILE=" + stage,
        "-e",
        "RUN=" + run,
        "-",
      ],
      {
        input: readFileSync("scripts/perf-stages.js"),
        encoding: "utf8",
        maxBuffer: 8e6,
        timeout: 3900000,
      },
    );
    // k6 fail() on a session renewal aborts only that iteration. Keep its
    // numeric HTTP status visible without publishing full request logs.
    const loginFailures = result.stderr?.match(/Login failed [0-9]+/g);
    if (loginFailures?.length) console.error("Login failures", loginFailures);
    const summary = result.stdout || "";
    const rows = query(
      `SELECT count(*),count(distinct "orderNumber"),coalesce(sum("totalAmount"),0) FROM "SalesOrder" WHERE "orderNumber" LIKE 'k6-${run}-%'`,
    )
      .split("|")
      .map(Number);
    const debit = stock - Number(balances()),
      movement = Number(ledger()) - sold;
    const mismatches = Number(
      query(`WITH sold AS (
      SELECT "productId","branchId",sum(quantity) AS qty FROM "StockMovement"
      WHERE type='SALE' GROUP BY 1,2
    ) SELECT count(*) FROM "InventoryStock" FULL JOIN sold USING ("productId","branchId")
      WHERE quantity IS DISTINCT FROM 500-coalesce(qty,0) OR quantity<0`),
    );
    const confirmed = Number(summary.match(/unique_sales\.+:\s+(\d+)/)?.[1]);
    const stats = {
      mismatches,
      confirmed,
      stage,
      exit: result.status,
      orders: rows[0],
      distinct: rows[1],
      total: rows[2],
      debit,
      movement,
    };
    console.log(summary, stats);
    const safe = summary
      .split("\n")
      .filter((line) =>
        /http_req_|checks_|iterations\.|vus_max|unique_sales|checkout_ms|dashboard_ms|data_sent|data_received/.test(
          line,
        ),
      )
      .join("\n");
    writeFileSync(
      out + "/" + stage + ".txt",
      safe + "\n" + JSON.stringify(stats) + "\n",
    );
    if (result.status !== 0) {
      console.error(result.stderr?.slice(-500));
      throw Error(stage + " stopped at safety or integrity gate");
    }
    assert.ok(
      mismatches === 0 &&
        confirmed === rows[0] &&
        rows[0] > 0 &&
        rows[0] === rows[1] &&
        rows[0] * 50 === rows[2] &&
        debit === movement &&
        debit === rows[0],
    );
  }
} finally {
  if (server) spawnSync("docker", ["rm", "-f", server]);
  spawnSync("docker", ["network", "disconnect", network, id]);
  spawnSync("docker", ["network", "rm", network]);
}
