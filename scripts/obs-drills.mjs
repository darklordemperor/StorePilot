import assert from "node:assert/strict";
import { setTimeout as wait } from "node:timers/promises";

// Only called from obs-smoke with freshly created, isolated containers.
async function seed() {
  const assert = require("node:assert/strict");
  const { PrismaService } = require("./dist/src/prisma/prisma.service");
  const {
    InventoryDomainService,
  } = require("./dist/src/inventory/inventory-domain.service");
  const prisma = new PrismaService();
  const key = "00000000-0000-4000-8000-000000000001";
  try {
    const owner = await prisma.user.findFirstOrThrow();
    await prisma.$transaction((tx) =>
      new InventoryDomainService().createBalance(
        tx,
        { branchId: key, productId: key, quantity: 10 },
        owner.id,
      ),
    );
    await prisma.inventoryReorderRule.create({
      data: { branchId: key, productId: key, minimum: 9, target: 15 },
    });
  } finally {
    await prisma.$disconnect();
  }
  const post = (path, data, token) =>
    fetch("http://127.0.0.1:3001/api/" + path, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(token ? { authorization: "Bearer " + token } : {}),
      },
      body: JSON.stringify(data),
    });
  const sample = { name: "LCP", device: "mobile", route: "/login", value: 800 };
  assert.equal((await post("metrics/rum", sample)).status, 204);
  assert.equal(
    (await post("metrics/rum", { ...sample, route: "/secret" })).status,
    400,
  );
  assert.equal(
    (await post("metrics/rum", { ...sample, route: "z".repeat(300) })).status,
    413,
  );
  const { accessToken } = await (
    await post("auth/login", {
      email: "owner@storepilot.local",
      password: "password123",
    })
  ).json();
  const body = {
    storeId: key,
    branchId: key,
    orderNumber: "OBS-1",
    idempotencyKey: key,
    items: [{ productId: key, quantity: 1 }],
  };
  const sale = async (data) => post("sales-orders", data, accessToken);
  const first = await sale(body);
  assert.equal(first.status, 201);
  assert.equal((await first.json()).id, (await (await sale(body)).json()).id);
  const rejected = await sale({
    ...body,
    orderNumber: "OBS-2",
    idempotencyKey: crypto.randomUUID(),
    items: [{ productId: key, quantity: 99 }],
  });
  assert.ok([400, 409, 422].includes(rejected.status), String(rejected.status));
  const text = await (await fetch("http://127.0.0.1:3001/api/metrics")).text();
  assert.match(
    text,
    /storepilot_http_requests_total\{method="POST",route="\/api\/sales-orders",status_code="4\d\d"\} 1/,
  );
  assert.match(text, /storepilot_rum_value_count\{[^}]*LCP[^}]*\} 1/);
}

export async function drills({
  network,
  run,
  call,
  docker,
  db,
  server,
  redis,
}) {
  for (const id of [db, server, redis]) {
    assert.match(id, /^[a-f0-9]{64}$/);
    assert.match(network, /^obs-[a-f0-9-]{36}$/);
    assert.ok(
      JSON.parse(
        docker("inspect", "-f", "{{json .NetworkSettings.Networks}}", id),
      )[network],
    );
  }
  const helper = run(
    "probe",
    "--tmpfs",
    "/pressure:rw,size=1m,mode=1777",
    "storepilot-obs:local",
    "sleep",
    "600",
  );
  const node = (source, id = helper) =>
    call(["exec", "-i", id, "node", "-"], source);
  const sql = (q) =>
    call(
      [
        "exec",
        "-i",
        db,
        "psql",
        "-XqAt",
        "-v",
        "ON_ERROR_STOP=1",
        "-U",
        "postgres",
        "-d",
        "obs",
      ],
      q,
    );
  const business = node(
    "console.log(require('./dist/src/metrics/business').businessQuery)",
    server,
  );
  const snapshot = (prefix = "") =>
    JSON.parse(
      sql(prefix + " SELECT row_to_json(t) FROM (" + business + ") t;"),
    );
  node("(" + seed.toString() + ")()", server);
  function reconcile() {
    const row = snapshot();
    assert.equal(row.discrepancies, 0);
    assert.equal(row.shortages, 1);
    const data =
      sql(`SELECT count(*),sum("totalAmount"),(SELECT sum(revenue) FROM "BusinessStatistic"),(SELECT sum(quantity) FROM "InventoryStock"),(SELECT count(*) FROM "StockMovement" WHERE type='SALE')
 FROM "SalesOrder" WHERE status='COMPLETED' AND ("completedAt" AT TIME ZONE 'Asia/Bangkok')::date=(now() AT TIME ZONE 'Asia/Bangkok')::date;`);
    assert.deepEqual(data.split("|").map(Number), [1, 50, 50, 9, 1]);
    assert.equal(sql('SELECT count(*) FROM "SalesOrder";'), "1");
  }
  reconcile();
  // Shadow a read in this psql session only. No stock or ledger writes.
  const broken = snapshot(
    'CREATE TEMP VIEW "InventoryStock" AS SELECT "branchId","productId",quantity+1 AS quantity FROM public."InventoryStock";',
  );
  assert.equal(broken.discrepancies, 1);
  const fixed = business.replace(
    "now()",
    "TIMESTAMPTZ '2026-11-10 04:00:00+00'",
  );
  const campaign = JSON.parse(
    sql(`CREATE TEMP VIEW "SalesOrder" AS
 SELECT h AS "completedAt",null::timestamptz AS "cancelledAt"
 FROM generate_series(timestamptz '2026-11-10 03:00:00+00',timestamptz '2026-09-15 03:00:00+00',interval '-7 days') h
 CROSS JOIN LATERAL generate_series(1,CASE WHEN extract(day FROM h AT TIME ZONE 'Asia/Bangkok') BETWEEN 9 AND 11 THEN 220 ELSE 100 END);
 SELECT row_to_json(t) FROM (${fixed}) t;`),
  );
  assert.equal(campaign.sales_hour, 220);
  assert.equal(campaign.expected_hour, 220);
  assert.equal(campaign.history_weeks, 8);
  assert.equal(
    node(
      "console.log(require('./dist/src/metrics/business').anomalous(" +
        campaign.sales_hour +
        "," +
        campaign.expected_hour +
        ",8))",
      server,
    ),
    "false",
  );
  console.log(
    "Campaign expected and actual 220, 8 weeks, no anomaly. Discrepancy detected:",
    broken.discrepancies,
  );
  const health = () =>
    node(
      "fetch('http://backend:3001/api/health',{signal:AbortSignal.timeout(2000)}).then(r=>console.log(r.status)).catch(()=>console.log('offline'))",
    );
  const report = {};
  const execDb = (q) =>
    docker("exec", "-d", db, "psql", "-U", "postgres", "-d", "obs", "-c", q);
  const dbReady = () => {
    try {
      return sql("SELECT 1;") === "1";
    } catch {
      return false;
    }
  };
  const until = async (test, ms) => {
    const end = performance.now() + ms;
    while (performance.now() < end) {
      if (test()) return;
      await wait(150);
    }
    throw Error("recovery deadline exceeded");
  };
  async function fault(name, inject, detect, restore, healthy = () => true) {
    const start = performance.now();
    inject();
    await until(detect, 10000);
    const detected = performance.now();
    assert.ok(detected - start < 10000, name + " detection");
    restore();
    await until(() => healthy() && health() === "200", 30000);
    const recovered = performance.now();
    assert.ok(recovered - detected < 30000, name + " recovery");
    reconcile();
    report[name] = {
      detectMs: Math.ceil(detected - start),
      recoverMs: Math.ceil(recovered - detected),
      reconciled: true,
    };
    console.log(name, report[name]);
  }
  await fault(
    "redis",
    () => docker("stop", "-t", "1", redis),
    () =>
      node(
        "fetch('http://backend:3001/api/metrics').then(r=>r.text()).then(t=>console.log(t.includes('storepilot_cache_redis_up 0')))",
      ) === "true",
    () => docker("start", redis),
    () => docker("exec", redis, "redis-cli", "ping") === "PONG",
  );
  await fault(
    "postgres",
    () => docker("stop", "-t", "2", db),
    () => health() !== "200",
    () => docker("start", db),
    dbReady,
  );
  await fault(
    "process",
    () => docker("kill", server),
    () => health() === "offline",
    () => docker("start", server),
  );
  // A bounded wait in the disposable database triggers a real statement timeout.
  let timedOut = false;
  await fault(
    "latency",
    () => {
      try {
        sql("SET statement_timeout='100ms'; SELECT pg_sleep(1);");
      } catch (e) {
        timedOut = e.stderr.includes("statement timeout");
      }
    },
    () => timedOut,
    () => {},
    dbReady,
  );
  const lock =
    "BEGIN; SET LOCAL statement_timeout='6s'; LOCK TABLE \"User\" IN ACCESS EXCLUSIVE MODE; SELECT pg_sleep(4); ROLLBACK;";
  const blocked = () =>
    Number(
      sql(
        "SELECT count(*) FROM pg_stat_activity WHERE wait_event_type='Lock' AND datname='obs';",
      ),
    );
  await fault(
    "pool",
    () => {
      execDb(lock);
      docker(
        "exec",
        "-d",
        helper,
        "node",
        "-e",
        `setTimeout(()=>Promise.allSettled(Array.from({length:5},()=>fetch('http://backend:3001/api/auth/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({email:'owner@storepilot.local',password:'fixture-failure'})}))),300)`,
      );
    },
    () => blocked() >= 2,
    () => {},
    () => blocked() === 0,
  );
  let full = false;
  await fault(
    "storage",
    () => {
      full =
        node(
          "try{require('fs').writeFileSync('/pressure/check',Buffer.alloc(2097152))}catch(e){console.log(e.code)}",
        ) === "ENOSPC";
    },
    () => full,
    () => node("require('fs').unlinkSync('/pressure/check')"),
    () =>
      node(
        "require('fs').writeFileSync('/pressure/check','ok');console.log(1)",
      ) === "1",
  );
  return report;
}
