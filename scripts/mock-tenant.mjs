import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

function workload(container, docker, password) {
  const net = "mock-" + randomUUID();
  const env = {
    ...process.env,
    MOCK_PASSWORD: password,
    THROTTLE_DISABLED: "true",
    PORT: "3001",
    DATABASE_URL: process.env.DATABASE_URL.replace(
      /127\.0\.0\.1:\d+/,
      "db:5432",
    ),
  };
  const run = (args, input) =>
    execFileSync("docker", args, { input, env, encoding: "utf8" }).trim();
  const script = readFileSync(new URL("./mock-tenants.js", import.meta.url));
  const k6 = "grafana/k6:1.0.0";
  run(["run", "--rm", "-i", k6, "inspect", "-"], script);
  docker("network", "create", "--internal", net);
  let server;
  try {
    docker("network", "connect", "--alias", "db", net, container);
    server = run([
      "run",
      "-d",
      "--network",
      net,
      "--network-alias",
      "api",
      "--cpus=2",
      "--memory=512m",
      "-e",
      "DATABASE_URL",
      "-e",
      "JWT_SECRET",
      "-e",
      "PORT",
      "-e",
      "THROTTLE_DISABLED",
      process.env.PERF_IMAGE || "storepilot-perf:api",
      "node",
      "dist/src/main.js",
    ]);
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
      assert.ok(
        i < 89 &&
          docker("inspect", "-f", "{{.State.Running}}", server) === "true",
        "API unavailable",
      );
    }
    const summary = JSON.parse(
      run(
        [
          "run",
          "--rm",
          "-i",
          "--network",
          net,
          "-e",
          "MOCK_PASSWORD",
          k6,
          "run",
          "--quiet",
          "--no-color",
          "-",
        ],
        script,
      ),
    );
    assert.deepEqual(
      [
        "login",
        "catalogue",
        "foreign",
        "report",
        "sale",
        "retry",
        "refund",
        "denied",
      ].map((key) => summary.operations[key].count),
      [6, 18, 12, 18, 18, 18, 12, 6],
    );
    return summary;
  } finally {
    if (server) spawnSync("docker", ["rm", "-f", server]);
    spawnSync("docker", ["network", "disconnect", net, container]);
    docker("network", "rm", net);
  }
}
export async function exercise({
  base,
  container,
  docker,
  password,
  edge,
  rebuildStatistics,
}) {
  // Apply the historic clock before live traffic. Never repair the API results before checking.
  await rebuildStatistics(base, { apply: true });
  const metrics = workload(container, docker, password);
  const changes = await rebuildStatistics(base, { apply: false });
  assert.ok(changes.every((row) => Number(row.changedDays) === 0));
  const sql = readFileSync(
    new URL("./mock-reconcile.sql", import.meta.url),
    "utf8",
  );
  async function audit(client) {
    const [report] = await client.$queryRawUnsafe(sql);
    assert.equal(
      report.errors,
      0,
      "fixture invariant violated " + JSON.stringify(report.reasons),
    );
    return report;
  }
  const verified = await audit(base);
  const corrupt = () =>
    base.$transaction(async (tx) => {
      await tx.salesOrder.updateMany({
        where: { orderNumber: "EDGE-SALE" },
        data: { totalAmount: { increment: 1 } },
      });
      await audit(tx);
      throw Error("corruption missed");
    });
  if (process.env.MOCK_INJECT_FAILURE === "1") await corrupt();
  await assert.rejects(corrupt(), /fixture invariant violated/);
  assert.deepEqual(await audit(base), verified);
  return { ...metrics, edge, ...verified, negativeTestRejected: true };
}
