// Run from the repository root. No published ports or persistent application volumes.
import { execFileSync, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import assert from "node:assert/strict";
import { setTimeout as wait } from "node:timers/promises";

const simulate = process.argv.includes("--drills");
const network = "obs-" + randomUUID(),
  ids = [];
const password = randomUUID();
const env = {
  ...process.env,
  POSTGRES_PASSWORD: password,
  POSTGRES_DB: "obs",
  JWT_SECRET: randomUUID(),
  DATABASE_URL: "postgresql://postgres:" + password + "@db:5432/obs",
};
const call = (args, input) =>
  execFileSync("docker", args, {
    env,
    input,
    encoding: "utf8",
    maxBuffer: 8 * 1024 * 1024,
    stdio: ["pipe", "pipe", "pipe"],
  }).trim();
const docker = (...args) => call(args);
const services = JSON.parse(
  docker("compose", "--profile", "logging", "config", "--format", "json"),
).services;
function run(alias, ...args) {
  const id = docker(
    "run",
    "-d",
    "--network",
    network,
    "--network-alias",
    alias,
    ...args,
  );
  ids.unshift(id);
  return id;
}
const mount = (from, to) => resolve(from) + ":" + to + ":ro";
async function ready(test, label) {
  for (let i = 0; i < 90; i++) {
    try {
      if (test()) return;
    } catch {}
    await wait(500);
  }
  throw Error(label + " unavailable");
}

async function fallback() {
  const assert = require("node:assert/strict");
  const base = "http://127.0.0.1:3001/api/";
  const login = await fetch(base + "auth/login", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      email: "owner@storepilot.local",
      password: "password123",
    }),
  });
  const { accessToken } = await login.json();
  const response = await fetch(
    base +
      "statistics/branch-performance?startDate=2026-12-05&endDate=2026-12-24",
    { headers: { authorization: "Bearer " + accessToken } },
  );
  assert.equal(response.status, 200);
  const body = await (await fetch(base + "metrics")).text();
  assert.match(body, /storepilot_cache_read_errors [1-9]/);
  assert.match(body, /storepilot_cache_redis_up 0/);
  assert.match(body, /storepilot_db_up 1/);
}
async function probe() {
  const assert = require("node:assert/strict");
  const api = "http://proxy/api/";
  const login = await fetch(api + "auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      email: "owner@storepilot.local",
      password: "password123",
    }),
  });
  assert.equal(login.status, 201);
  const { accessToken } = await login.json();
  const id = require("node:crypto").randomBytes(16).toString("hex");
  const headers = {
    Authorization: "Bearer " + accessToken,
    traceparent: "00-" + id + "-123456789abcdeff-00",
    "x-request-id": "obs-probe",
  };
  const url =
    api +
    "statistics/branch-performance?startDate=2026-12-01&endDate=2026-12-25";
  const res = await fetch(url, { headers });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("x-trace-id"), id);
  assert.equal(res.headers.get("x-request-id"), "obs-probe");
  delete headers.traceparent;
  delete headers["x-request-id"];
  await (await fetch(url, { headers })).text();
  const list = await fetch(api + "products?limit=50", { headers });
  assert.equal(list.status, 200);
  await list.text();
  await fetch(api + "missing-sensitive-path?token=hidden-probe");
  const metrics = await (
    await fetch("http://127.0.0.1:3001/api/metrics")
  ).text();
  const values = {};
  for (const name of [
    "db_up",
    "db_statements_up",
    "db_pool_limit",
    "db_database_bytes",
    "cache_l1_hits",
    "cache_l2_misses",
    "cache_redis_up",
    "cache_redis_used_memory",
  ]) {
    const value = Number(
      metrics
        .split("\n")
        .find((l) => l.startsWith("storepilot_" + name + " "))
        ?.split(" ")[1],
    );
    assert.ok(value > 0, name + "=" + value);
    values[name] = value;
  }
  assert.ok(!metrics.includes("missing-sensitive-path"));
  const sizes = metrics
    .split("\n")
    .filter(
      (l) =>
        l.startsWith("storepilot_http_body_bytes_total") &&
        l.includes('/products"'),
    );
  assert.equal(sizes.length, 2);
  const bytes = (side) =>
    Number(sizes.find((l) => l.includes(side)).split(" ")[1]);
  assert.ok(bytes("wire") > 0 && bytes("raw") > bytes("wire"), sizes.join(","));
  for (let i = 0; i < 45; i++) {
    await new Promise((r) => setTimeout(r, 1000));
    const result = await fetch("http://tempo:3200/api/traces/" + id, {
      headers: { accept: "application/json" },
    });
    if (!result.ok) continue;
    const text = await result.text();
    if (!text.includes("postgresql") || !text.includes("redis")) continue;
    assert.ok(
      !text.includes("password123") &&
        !text.includes(accessToken) &&
        !text.includes("2026-12-01"),
    );
    console.log(
      JSON.stringify({ id, values, sizes, postgresql: true, redis: true }),
    );
    return;
  }
  throw Error("Missing PostgreSQL or Redis spans");
}
docker("network", "create", "--internal", network);
let server;
try {
  run(
    "tempo",
    "-v",
    mount("monitoring/tempo.yml", "/etc/tempo.yaml"),
    services.tempo.image,
    "-config.file=/etc/tempo.yaml",
  );
  run(
    "collector",
    "-v",
    mount("monitoring/collector.yml", "/etc/collector.yaml"),
    services.collector.image,
    "--config=/etc/collector.yaml",
  );
  const db = run(
    "db",
    "-e",
    "POSTGRES_PASSWORD",
    "-e",
    "POSTGRES_DB",
    "-v",
    mount(
      "monitoring/pg-stat-statements.sql",
      "/docker-entrypoint-initdb.d/obs.sql",
    ),
    "postgres:16-alpine",
    "postgres",
    "-c",
    "shared_preload_libraries=pg_stat_statements",
  );
  const redis = run("redis", "redis:7-alpine");
  await ready(
    () =>
      docker(
        "exec",
        db,
        "pg_isready",
        "-h",
        "127.0.0.1",
        "-U",
        "postgres",
        "-d",
        "obs",
      ).includes("accepting"),
    "pg",
  );
  server = run(
    "backend",
    "--network-alias",
    "frontend",
    "-e",
    "DATABASE_URL",
    "-e",
    "JWT_SECRET",
    "-e",
    "REDIS_URL=redis://redis:6379",
    "-e",
    "TRACE_SAMPLE_RATIO=1",
    "-e",
    "OTEL_EXPORTER_OTLP_TRACES_ENDPOINT=http://collector:4318/v1/traces",
    ...(simulate
      ? ["-e", "DB_POOL_MAX=2", "-e", "OBS_BUSINESS_ENABLED=true"]
      : []),
    "storepilot-obs:local",
  );
  await ready(
    () =>
      docker(
        "exec",
        server,
        "node",
        "-e",
        "fetch('http://127.0.0.1:3001/api/health').then(r=>console.log(r.status))",
      ) === "200",
    "api",
  );
  const hash = docker(
    "exec",
    server,
    "node",
    "-e",
    "console.log(require('bcryptjs').hashSync('password123',10))",
  );
  const seed = readFileSync("scripts/perf-data.sql", "utf8").split(
    'INSERT INTO "Customer"',
  )[0];
  call(
    [
      "exec",
      "-i",
      db,
      "psql",
      "-U",
      "postgres",
      "-d",
      "obs",
      "-v",
      "ON_ERROR_STOP=1",
      "-v",
      "hash=" + hash,
    ],
    seed + "COMMIT;",
  );
  run(
    "proxy",
    "-v",
    mount("nginx/storepilot.conf", "/etc/nginx/conf.d/default.conf"),
    "nginx:alpine",
  );
  await wait(1500);
  const report = JSON.parse(
    call(["exec", "-i", server, "node", "-"], "(" + probe.toString() + ")()"),
  );
  const logs = docker("logs", server);
  const line = logs
    .split("\n")
    .find((row) => row.includes(report.id) && row.includes("obs-probe"));
  assert.ok(line, "No correlated request log");
  const logged = JSON.parse(line);
  assert.equal(logged.traceId, report.id);
  assert.equal(logged.requestId, "obs-probe");
  assert.equal(logged.route, "/api/statistics/branch-performance");
  assert.match(logged.spanId, /^[0-9a-f]{16}$/);
  if (simulate)
    report.drills = await (
      await import("./obs-drills.mjs")
    ).drills({ network, run, call, docker, db, server, redis });
  docker("stop", "-t", "1", redis);
  call(["exec", "-i", server, "node", "-"], "(" + fallback.toString() + ")()");
  report.redisFallback = true;
  assert.doesNotMatch(
    logs,
    /hidden-probe|missing-sensitive-path|password123|owner@storepilot.local/,
  );
  delete report.id;
  console.log(JSON.stringify({ ...report, logCorrelation: true }, null, 2));
} catch (error) {
  console.error(error.stderr?.slice(-1000) ?? error.message);
  process.exitCode = 1;
} finally {
  if (ids.length) docker("rm", "-fv", ...ids);
  for (const id of ids)
    assert.notEqual(spawnSync("docker", ["inspect", id]).status, 0);
  docker("network", "rm", network);
}
