import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { createServer } from "node:net";
import { once } from "node:events";
import { mkdirSync, writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { setTimeout as sleep } from "node:timers/promises";
import { docker, images, passwords, stack } from "./production.mjs";
import { pitr } from "./pitr-drill.mjs";
import { replicate } from "./replicate.mjs";
import { decide, resize, route } from "./slots.mjs";

const secret = () => randomBytes(32).toString("hex");
const project = "pilotdr" + secret().slice(0, 12);
const server = createServer();
server.listen(0, "127.0.0.1");
await once(server, "listening");
const port = String(server.address().port);
server.close();
const env = { PILOT_ORIGIN: "https://pilot.example", PILOT_PORT: port };
for (const k of passwords) env[k] = secret();
const tags = [
  "storepilot-infra-api:check",
  "storepilot-infra-web:check",
  "postgres:16-alpine",
  "nginx:alpine",
  "storepilot-infra-backup:check",
  "redis:7-alpine",
];
const keys = [...images, "PILOT_REDIS_IMAGE"];
for (const [i, k] of keys.entries())
  env[k] = docker([
    "image",
    "inspect",
    tags[i],
    "--format",
    "{{index .RepoDigests 0}}",
  ]);
const { compose, preflight } = stack(env, project, true);
const result = { images: Object.fromEntries(keys.map((k) => [k, env[k]])) };
const admin = (c) => (sql) =>
  c(
    [
      "exec",
      "-T",
      "postgres",
      "psql",
      "-XAt",
      "-v",
      "ON_ERROR_STOP=1",
      "-U",
      "pilot_admin",
      "-d",
      "pilot",
    ],
    sql,
  );
const sql = admin(compose);
const down = (c) => c(["down", "--volumes", "--timeout", "4"]);
function log(k, v) {
  console.log(k, v);
  result[k] = v;
}
const base = "http://127.0.0.1:" + port + "/api/";
const password = secret();
const services = ["backend", "frontend", "gateway"];
const up = (c) => c(["up", "-d", "--wait", ...services]);
const gatewayId = (c) => c(["ps", "-q", "gateway"]);
const run = ["run", "--rm", "--no-deps", "-T"];
async function exercise(c, name, dr = false) {
  const gateway = gatewayId(c);
  const headers = { "Content-Type": "application/json", Connection: "close" };
  async function hit(path, body, method = "GET") {
    const start = performance.now();
    const r = await fetch(base + path, {
      method,
      headers,
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(8000),
    });
    const data = await r.text();
    assert(r.ok, path + " " + r.status + " " + data.slice(0, 200));
    return {
      ms: Math.round(performance.now() - start),
      slot: r.headers.get("x-pilot-slot"),
      data,
    };
  }
  async function switchTo(slots) {
    await route(gateway, name, slots);
    for (let i = 0; i < 25; i++) {
      if ((await hit("health/ready")).slot === slots.join("-")) return;
      await sleep(80);
    }
    throw Error("Gateway did not switch");
  }
  await switchTo([1]);
  const token = JSON.parse(
    (
      await hit(
        "auth/login",
        { email: "owner@storepilot.local", password },
        "POST",
      )
    ).data,
  ).accessToken;
  assert(token);
  headers.Authorization = "Bearer " + token;
  const path = "products?limit=5";
  const day = (offset) =>
    new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);
  const stats =
    "statistics/branch-performance?startDate=" + day(-1) + "&endDate=" + day(1);
  async function mixed() {
    const times = [],
      start = performance.now();
    for (let i = 0; i < 10; i++) {
      const batch = await Promise.all(
        [path, stats, "sales-orders?limit=5", "health/ready"].map((p) =>
          hit(p),
        ),
      );
      times.push(...batch.map((r) => r.ms));
    }
    return {
      requests: times.length,
      p95: times.sort((a, b) => a - b)[37],
      rps: Math.round(40000 / (performance.now() - start)),
    };
  }
  const one = dr ? null : await mixed();
  const next = dr ? 2 : decide(1, one.rps, 60000);
  assert.equal(next, 2);
  const budget = resize(c, next);
  await switchTo([1, 2]);
  if (!dr) {
    const two = await mixed();
    const cooldown = decide(2, 0, 15000);
    assert.equal(cooldown, 2);
    assert.equal(decide(2, 0, 60000), 1);
    const jobs = sql(
      `select count(*),sum(attempts),min(status::text) from "BackgroundJob" where name='history.prune' or type='history.prune'`,
    );
    assert.equal(jobs, "1|1|COMPLETED");
    const peers = Number(
      c([
        "exec",
        "-T",
        "redis",
        "redis-cli",
        "--raw",
        "pubsub",
        "numsub",
        "storepilot:events",
      ])
        .split("\n")
        .at(-1),
    );
    assert.equal(peers, 2);
    log("scale", {
      one,
      two,
      budget,
      cooldown,
      jobs,
      peers,
      connections: Number(
        sql("select count(*) from pg_stat_activity where usename='pilot_app'"),
      ),
    });
  }
  await switchTo([1]);
  docker(["stop", "-t", "3", name + "-frontend-2"]);
  await assert.rejects(route(gateway, name, [2]));
  assert.equal((await hit(path)).slot, "1");
  docker(["start", name + "-frontend-2"]);
  for (let i = 0; i < 30; i++) {
    if (
      docker([
        "inspect",
        "--format",
        "{{.State.Health.Status}}",
        name + "-frontend-2",
      ]) === "healthy"
    )
      break;
    await sleep(350);
  }
  async function stream(slot) {
    const s = await fetch(base + "events/stream", {
      headers,
      signal: AbortSignal.timeout(15000),
    });
    assert.equal(s.status, 200);
    assert.match(s.headers.get("content-type"), /text\/event-stream/);
    assert.equal(s.headers.get("x-pilot-slot"), slot);
    return s.body;
  }
  let sse = await stream("1");
  const timeline = [];
  async function monitor(stage, fn) {
    let complete = false;
    const start = Date.now(),
      times = [],
      slots = new Set();
    let errors = 0;
    const traffic = (async () => {
      do {
        try {
          const r = await hit("health/ready");
          times.push(r.ms);
          slots.add(r.slot);
        } catch {
          errors++;
        }
        await sleep(40);
      } while (!complete);
    })();
    try {
      await fn();
      await sleep(200);
    } finally {
      complete = true;
      await traffic;
    }
    timeline.push({
      stage,
      elapsedMs: Date.now() - start,
      slots: [...slots],
      requests: times.length,
      errors,
      p95: times.sort((a, b) => a - b)[Math.ceil(times.length * 0.95) - 1],
      max: times.at(-1),
    });
    assert.equal(errors, 0);
    assert.equal(slots.size, 2);
  }
  if (!dr) {
    const id = sql(`select id from "SalesOrder" where status='DRAFT' limit 1`);
    assert.match(id, /^[a-f0-9-]{36}$/);
    const [productId, branchId] = sql(
      `select i."productId",o."branchId" from "SalesOrderItem" i join "SalesOrder" o on o.id=i."salesOrderId" where o.id='${id}'`,
    ).split("|");
    await hit(
      "stock-movements",
      { productId, branchId, type: "IN", quantity: 10 },
      "POST",
    );
    sql(`ALTER TABLE "SalesOrder" ADD COLUMN drill_optional text;
   CREATE FUNCTION delay_drill() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN PERFORM pg_sleep(3); RETURN NEW; END $$;
   CREATE TRIGGER delay_checkout BEFORE UPDATE ON "SalesOrder" FOR EACH ROW WHEN (OLD.status='DRAFT') EXECUTE FUNCTION delay_drill();`);
    const checkout = () =>
      hit("sales-orders/" + id, { status: "COMPLETED" }, "PATCH");
    const first = checkout();
    first.catch(() => {});
    await sleep(350);
    assert.equal(
      sql("select count(*) from pg_stat_activity where wait_event='PgSleep'"),
      "1",
    );
    await monitor("switch", () => switchTo([2]));
    const peer = await stream("2");
    const cached = (await hit(stats)).data;
    assert.equal(
      sql("select count(*) from pg_stat_activity where wait_event='PgSleep'"),
      "1",
    );
    const second = checkout();
    const writes = await Promise.all([first, second]);
    assert.deepEqual(
      writes.map((w) => w.slot),
      ["1", "2"],
    );
    let event = "";
    for await (const chunk of peer) {
      event += Buffer.from(chunk).toString();
      if (event.includes(id) && event.includes("SALE_COMPLETED")) break;
    }
    assert(event.includes(id) && event.includes("SALE_COMPLETED"));
    assert.notEqual((await hit(stats)).data, cached);
    assert.equal(
      sql(
        `select quantity from "InventoryStock" where "productId"='${productId}' and "branchId"='${branchId}'`,
      ),
      "8",
    );
    const ledger = sql(
      `select count(*),sum(abs(quantity)) from "StockMovement" where "salesOrderId"='${id}' and type='SALE'`,
    );
    assert.equal(ledger, "1|2");
    sql(
      'DROP TRIGGER delay_checkout ON "SalesOrder"; DROP FUNCTION delay_drill()',
    );
    log("checkout", {
      ledger,
      stock: [10, 8],
      peerEvent: true,
      statisticsChanged: true,
      writes: writes.map(({ slot, ms }) => ({ slot, ms })),
    });
  } else await monitor("cutover", () => switchTo([2]));
  await sse.cancel();
  sse = await stream("2");
  await hit(path);
  await monitor("rollback", () => switchTo([1]));
  await sse.cancel();
  await (await stream("1")).cancel();
  await hit(path);
  log(dr ? "drTraffic" : "rollout", {
    unhealthyRejected: true,
    sse: ["1", "2", "1"],
    timeline,
  });
}
const root = mkdtempSync(join(tmpdir(), "pilotdr-"));
const source = join(root, "source"),
  vault = join(root, "vault");
const recovery = project + "recovered";
const escrow = env.PILOT_BACKUP_PASSWORD;
const restored = { ...env };
for (const k of passwords) restored[k] = secret();
const target = stack(restored, recovery, true);
const reconcile = `select count(*),sum("totalAmount")::numeric(18,2) from "SalesOrder" where status='COMPLETED';
select count(*),sum(quantity),md5(string_agg("branchId"||"productId"||quantity,',' order by "branchId","productId")) from "InventoryStock";
select count(*),sum(quantity) from "StockMovement";`;
const volumes = (p) =>
  docker([
    "volume",
    "ls",
    "-q",
    "--filter",
    "label=com.docker.compose.project=" + p,
  ]);
let removed = false;
preflight();
try {
  compose(["up", "-d", "--wait", "postgres"]);
  log("pitr", await pitr(project, env.PILOT_POSTGRES_IMAGE, compose, sql));
  sql("DROP TABLE recovery_marker");
  up(compose);
  compose(
    [
      ...run,
      "--entrypoint",
      "sh",
      "migrate",
      "-ec",
      "read STOREPILOT_DEMO_PASSWORD; export STOREPILOT_DEMO_PASSWORD; node dist/prisma/seed.js",
    ],
    password + "\n",
  );
  await exercise(compose, project);
  compose([
    "exec",
    "-T",
    "backend",
    "sh",
    "-ec",
    "echo recovered-image > /app/uploads/recovery.txt",
  ]);
  const before = sql(reconcile);
  const snapshot = Date.now();
  compose([...run, "backup", "once"]);
  mkdirSync(source);
  docker([
    "run",
    "--rm",
    "--network",
    "none",
    "-v",
    project + "_archives:/in:ro",
    "-v",
    source + ":/out",
    env.PILOT_POSTGRES_IMAGE,
    "sh",
    "-ec",
    "cp /in/auto-pilot-*.gpg /out/",
  ]);
  await assert.rejects(replicate(source, vault), { code: "ENOENT" });
  mkdirSync(vault);
  writeFileSync(join(vault, ".storepilot-vault"), "v1");
  await assert.rejects(
    replicate(source, vault, Number.MAX_SAFE_INTEGER),
    /capacity/,
  );
  const pairs = await replicate(source, vault);
  assert.equal(pairs.length, 1);
  assert.deepEqual(await replicate(source, vault), pairs);
  log("replication", {
    pairs,
    disconnected: true,
    capacityRejected: true,
    retryVerified: true,
  });
  sql("CREATE TABLE after_snapshot(x int)");
  const incident = Date.now();
  down(compose);
  removed = true;
  assert.equal(volumes(project), "");
  rmSync(source, { recursive: true });
  target.preflight();
  const c = target.compose;
  assert.equal(volumes(recovery), "");
  c(["up", "-d", "--wait", "postgres"]);
  const args = [
    ...run,
    "-v",
    join(vault, pairs[0].id) + ":/pair:ro",
    "-v",
    recovery + "_uploads:/recovered",
    "-v",
    process.cwd() + "/scripts/restore-pair.sh:/restore.sh:ro",
    "--entrypoint",
    "sh",
    "backup",
    "/restore.sh",
  ];
  c(args, undefined, true);
  const restore = Date.now();
  stack({ ...restored, PILOT_BACKUP_PASSWORD: escrow }, recovery, true).compose(
    args,
  );
  const restoreMs = Date.now() - restore;
  assert.equal(admin(c)(reconcile), before);
  assert.equal(admin(c)("select to_regclass('after_snapshot') is null"), "t");
  up(c);
  assert.equal(
    c(["exec", "-T", "backend", "cat", "/app/uploads/recovery.txt"]),
    "recovered-image",
  );
  assert.equal(admin(c)(reconcile), before);
  await exercise(c, recovery, true);
  const rtoMs = Date.now() - incident,
    rpoMs = incident - snapshot;
  assert(rtoMs < 180000 && rpoMs < 26 * 3600000);
  log("recovery", {
    sourceVolumesRemoved: true,
    rotatedCredentials: true,
    wrongKeyRejected: true,
    upload: true,
    before,
    after: admin(c)(reconcile),
    restoreMs,
    rpoMs,
    rtoMs,
  });
} finally {
  if (!removed) down(compose);
  down(target.compose);
  rmSync(root, { recursive: true, force: true });
  assert.equal(volumes(project) + volumes(recovery), "");
}
log("cleanup", true);
mkdirSync("output/infra", { recursive: true });
writeFileSync(
  "output/infra/reliability.json",
  JSON.stringify(result, null, 2) + "\n",
);
