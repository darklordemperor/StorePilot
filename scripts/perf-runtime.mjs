import { execFileSync, spawnSync, execFile } from "node:child_process";
import { promisify } from "node:util";
import { randomUUID } from "node:crypto";
import {
  mkdtempSync,
  readFileSync,
  writeFileSync,
  rmSync,
  existsSync,
  mkdirSync,
} from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { connect } from "node:http2";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import assert from "node:assert/strict";
const tag = process.argv[2] || "after";
assert.ok(["before", "after"].includes(tag));
const suffix = tag === "before" ? "-before" : "";
const dir = mkdtempSync(join(tmpdir(), "sp-infra-"));
const network = "perf-" + randomUUID(),
  containers = [];
const docker = (...args) =>
  execFileSync("docker", args, { encoding: "utf8" }).trim();
const run = (name, ...args) => {
  const id = docker(
    "run",
    "-d",
    "--network",
    network,
    "--network-alias",
    name,
    "--label",
    "storepilot.perf=runtime",
    ...args,
  );
  containers.push(id);
  return id;
};
const port = (id, p) =>
  docker("port", id, p + "/tcp")
    .split(":")
    .pop();
const url = (id, p) => "http://127.0.0.1:" + port(id, p);
const waitFor = async (id, endpoint, start) => {
  for (let i = 0; i < 120; i++) {
    try {
      const res = await fetch(endpoint, { signal: AbortSignal.timeout(1500) });
      await res.text();
      if (res.ok) return Date.now() - start;
    } catch {}
    if (docker("inspect", "-f", "{{.State.Running}}", id) !== "true")
      throw Error("container failed readiness check");
    await delay(500);
  }
  throw Error("service unavailable");
};
const report = { tag };
const cert = join(dir, "dev.crt"),
  key = join(dir, "dev.key");
const gitSSL = "C:/Program Files/Git/usr/bin/openssl.exe";
try {
  execFileSync(
    existsSync(gitSSL) ? gitSSL : "openssl",
    [
      "req",
      "-x509",
      "-newkey",
      "rsa:2048",
      "-nodes",
      "-days",
      "1",
      "-subj",
      "/CN=localhost",
      "-addext",
      "subjectAltName=DNS:localhost",
      "-keyout",
      key,
      "-out",
      cert,
    ],
    { stdio: "ignore" },
  );
  const original =
    tag === "before"
      ? execFileSync(
          "git",
          [
            "show",
            (process.env.PERF_BASE_REF || "a9f64d5") + ":nginx/storepilot.conf",
          ],
          { encoding: "utf8" },
        )
      : readFileSync("nginx/storepilot.conf", "utf8");
  writeFileSync(
    join(dir, "default.conf"),
    original.replace(
      "listen 80;",
      "listen 80; listen 443 ssl; http2 on; ssl_certificate /probe/dev.crt; ssl_certificate_key /probe/dev.key;",
    ),
  );
  docker("network", "create", network);
  const password = randomUUID();
  const db = run(
    "db",
    "-e",
    "POSTGRES_PASSWORD=" + password,
    "postgres:16-alpine",
    "-c",
    "log_min_duration_statement=100",
    "-c",
    "shared_preload_libraries=pg_stat_statements",
  );
  const sql = (statement) =>
    docker("exec", db, "psql", "-U", "postgres", "-Atc", statement);
  for (let i = 0; i < 90; i++) {
    if (
      !spawnSync("docker", [
        "exec",
        db,
        "pg_isready",
        "-U",
        "postgres",
        "-h",
        "127.0.0.1",
      ]).status
    )
      break;
    await delay(400);
  }
  sql("CREATE EXTENSION pg_stat_statements");
  const redis = run(
    "redis",
    "--memory=320m",
    "redis:7-alpine",
    "redis-server",
    "--maxmemory",
    "256mb",
    "--maxmemory-policy",
    "allkeys-lru",
  );
  for (const name of ["api", "front"]) {
    const image = "storepilot-perf:" + name + suffix;
    report[name + "Bytes"] = Number(
      docker("image", "inspect", "-f", "{{.Size}}", image),
    );
    report[name + "Layers"] = JSON.parse(
      docker("image", "inspect", "-f", "{{json .RootFS.Layers}}", image),
    ).length;
  }
  const start = Date.now();
  const api = run(
    "backend",
    "--memory=512m",
    "-p",
    "127.0.0.1::3001",
    "-e",
    "PORT=3001",
    "-e",
    "THROTTLE_DISABLED=true",
    "-e",
    "REDIS_URL=redis://redis:6379",
    "-e",
    "DATABASE_URL=postgresql://postgres:" + password + "@db:5432/postgres",
    "-e",
    "JWT_SECRET=" + randomUUID(),
    "storepilot-perf:api" + suffix,
  );
  const direct = url(api, 3001);
  report.apiReadyMs = await waitFor(api, direct + "/api/health", start);
  docker("exec", api, "node", "dist/prisma/seed.js");
  const frontStart = Date.now();
  const front = run(
    "frontend",
    "--memory=512m",
    "-p",
    "127.0.0.1::3000",
    "storepilot-perf:front" + suffix,
  );
  report.frontReadyMs = await waitFor(
    front,
    url(front, 3000) + "/login",
    frontStart,
  );
  const proxy = run(
    "proxy",
    "--memory=128m",
    "-p",
    "127.0.0.1::80",
    "-p",
    "127.0.0.1::443",
    "-v",
    dir + ":/probe:ro",
    "-v",
    join(dir, "default.conf") + ":/etc/nginx/conf.d/default.conf:ro",
    "nginx:alpine",
  );
  const via = url(proxy, 80),
    frontUrl = url(front, 3000);
  await waitFor(proxy, via + "/api/health", Date.now());
  const html = await (await fetch(via + "/login")).text();
  const chunk = html.match(/src="(\/_next\/static\/[^"]+\.js)"/)?.[1];
  assert.ok(chunk);
  const staticResponse = await fetch(via + chunk);
  assert.ok(staticResponse.ok);
  report.staticPolicy = staticResponse.headers.get("cache-control");
  assert.match(report.staticPolicy, /immutable/);
  const missing = await fetch(
    via + "/_next/static/chunks/no-such-probe-file.js",
  );
  assert.equal(missing.status, 404);
  report.missingPolicy = missing.headers.get("cache-control");
  assert.doesNotMatch(report.missingPolicy || "", /immutable/);
  const h2start = performance.now();
  const client = connect("https://127.0.0.1:" + port(proxy, 443), {
    servername: "localhost",
    ca: readFileSync(cert),
  });
  try {
    await once(client, "connect");
    report.tls = client.socket.getProtocol();
    assert.equal(client.alpnProtocol, "h2");
    report.handshakeMs = performance.now() - h2start;
    const timings = [];
    for (let i = 0; i < 30; i++) {
      const start = performance.now();
      const req = client.request({ ":path": "/api/health" });
      req.end();
      const [headers] = await once(req, "response");
      assert.equal(headers[":status"], 200);
      req.resume();
      await once(req, "end");
      report.h2 = headers[":status"];
      timings.push(performance.now() - start);
    }
    report.h2HealthP95 = timings.sort((a, b) => a - b)[28];
    const httpTimes = [];
    for (let i = 0; i < 30; i++) {
      const start = performance.now();
      const response = await fetch(via + "/api/health");
      assert.ok(response.ok);
      await response.text();
      httpTimes.push(performance.now() - start);
    }
    report.httpHealthP95 = httpTimes.sort((a, b) => a - b)[28];
  } finally {
    client.close();
  }
  const login = await fetch(direct + "/api/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      email: "owner@storepilot.local",
      password: "password123",
    }),
  });
  assert.equal(login.status, 201);
  const headers = {
    Authorization: "Bearer " + (await login.json()).accessToken,
  };
  const stream = new AbortController();
  const heartbeat = (async () => {
    const res = await fetch(via + "/api/events/stream", {
      headers,
      signal: AbortSignal.any([stream.signal, AbortSignal.timeout(40000)]),
    });
    assert.equal(res.status, 200);
    let data = "";
    for await (const chunk of res.body) {
      data += Buffer.from(chunk).toString();
      if (data.includes("HEARTBEAT")) return true;
    }
    return false;
  })().catch(() => false);
  for (const [label, base] of [
    ["direct", direct],
    ["proxy", via],
  ]) {
    const times = [];
    const sample = promisify(execFile)("docker", [
      "stats",
      "--no-stream",
      "--format",
      "{{.CPUPerc}} {{.MemUsage}}",
      api,
      front,
      proxy,
    ]);
    const t = performance.now();
    await Promise.all(
      Array.from({ length: 5 }, async () => {
        for (let i = 0; i < 60; i++) {
          const start = performance.now();
          const response = await fetch(
            i % 4 === 0
              ? (label === "direct" ? frontUrl : base) + chunk
              : base + "/api/products?limit=20",
            { headers, signal: AbortSignal.timeout(5000) },
          );
          assert.equal(response.status, 200);
          await response.arrayBuffer();
          times.push(performance.now() - start);
        }
      }),
    );
    const duration = performance.now() - t;
    report[label] = {
      n: times.length,
      rps: (times.length * 1000) / duration,
      p95: times.sort((a, b) => a - b)[284],
      resources: (await sample).stdout.trim().split("\n"),
    };
  }
  report.pg = sql(
    "SELECT current_setting('autovacuum'),count(*) FILTER (WHERE wait_event_type='Lock'),count(*) FILTER (WHERE backend_type='client backend') FROM pg_stat_activity",
  );
  report.queries = sql(
    "SELECT count(*),round(max(mean_exec_time)::numeric,2),count(*) FILTER(WHERE max_exec_time>100) FROM pg_stat_statements WHERE query LIKE 'SELECT%'",
  );
  report.pool = JSON.parse(
    docker(
      "exec",
      api,
      "node",
      "-e",
      `const {Pool}=require('pg');const pool=new Pool({connectionString:process.env.DATABASE_URL,max:15});(async()=>{await pool.query('SELECT 1');let max=0;const samples=await Promise.all(Array.from({length:30},async()=>{const start=performance.now();const promise=pool.connect();max=Math.max(max,pool.waitingCount);const c=await promise;const ms=performance.now()-start;try{await c.query('SELECT 1')}finally{c.release()}return ms}));console.log(JSON.stringify({max,p95:samples.sort((a,b)=>a-b)[28]}));await pool.end()})();`,
    ),
  );
  report.redis = docker("exec", redis, "redis-cli", "info")
    .split(/\r?\n/)
    .filter((s) =>
      /^(used_memory|maxmemory|maxmemory_policy|evicted_keys|total_connections_received|connected_clients):/.test(
        s,
      ),
    );
  report.heartbeat = await heartbeat;
  stream.abort();
  assert.ok(report.heartbeat);
  docker("stop", "-t", "1", redis);
  const degraded = await fetch(
    via +
      "/api/statistics/branch-performance?startDate=2026-01-01&endDate=2026-01-02",
    { headers },
  );
  report.redisOffline = degraded.status;
  assert.ok(degraded.ok);
  report.health = await (await fetch(via + "/api/health"))
    .json()
    .then((r) => r.status);
  assert.equal(report.health, "ok");
  const out = "output/performance";
  mkdirSync(out, { recursive: true });
  writeFileSync(
    out + "/runtime-" + tag + ".json",
    JSON.stringify(report, null, 2),
  );
  console.log(report);
} finally {
  for (const id of containers.reverse()) spawnSync("docker", ["rm", "-fv", id]);
  spawnSync("docker", ["network", "rm", network]);
  rmSync(dir, { recursive: true, force: true });
}
