const { db, base, password, run, start, wait } = require("./asr-fixture.cjs");
const { spawn } = require("node:child_process");
const { once } = require("node:events");
const { readFileSync, writeFileSync, mkdirSync } = require("node:fs");
const assert = require("node:assert/strict");
const budget = [500, 150, 100, 200];
const profiles = {
  smoke: [5, 60, 60, budget],
  normal: [50, 300, 60, budget],
  load: [100, 600, 60, [650, 200, 150, 250]],
  stress: [300, 900, 150, [900, 300, 200, 350]],
  spike: [500, 120, 120, [1500, 500, 350, 600]],
  soak: [100, 3600, 60, [650, 200, 150, 250]],
};
async function sample(pool) {
  const r = await fetch(base(0) + "metrics", {
    signal: AbortSignal.timeout(4000),
  });
  assert(r.ok);
  const body = await r.text();
  for (const key of ["waiting", "connections", "checked_out", "limit"]) {
    const n = Number(
      body.match(new RegExp("storepilot_db_pool_" + key + " (\\d+)\\n"))?.[1],
    );
    assert(Number.isFinite(n), key);
    pool[key] = Math.max(n, pool[key] || 0);
  }
  pool.samples++;
}
async function stage(name) {
  const [vus, seconds, period, limits] = profiles[name];
  const profile = { vus, seconds, period, limits };
  const pool = { samples: 0 };
  const cycles = (vus * seconds) / period;
  const {
    rows: [{ id: marker }],
  } = await db.query("SELECT clock_timestamp()::timestamp(3)::text id");
  const hostLine = () =>
    readFileSync(process.env.RUNNER_TEMP + "/host", "utf8")
      .trim()
      .split("\n");
  const offset = hostLine().length;
  await sample(pool);
  const child = spawn(
    "docker",
    [
      "run",
      "--rm",
      "--network",
      "host",
      "-i",
      "-e",
      "FIXTURE_PASSWORD",
      "-e",
      "PROFILE",
      "grafana/k6:1.0.0",
      "run",
      "--quiet",
      "--no-color",
      "--summary-trend-stats",
      "p(95),p(99),count",
      "-",
    ],
    {
      env: {
        ...process.env,
        FIXTURE_PASSWORD: password,
        PROFILE: JSON.stringify(profile),
      },
    },
  );
  const exit = once(child, "close");
  let output = "";
  child.stdout.on("data", (chunk) => (output += chunk));
  child.stderr.on("data", (chunk) =>
    console.error(
      chunk.toString().replaceAll(password, "[redacted]").slice(0, 220),
    ),
  );
  child.stdin.end(readFileSync("scripts/asr-stages.js"));
  while (child.exitCode === null && child.signalCode === null) {
    await wait(4000);
    try {
      await sample(pool);
    } catch {
      pool.missed = (pool.missed || 0) + 1;
    }
  }
  const [code] = await exit;
  const {
    rows: [audit],
  } = await db.query(
    `WITH families AS (
 SELECT "familyId", count(*) n, count(distinct "tokenHash") hashes, count(*) FILTER(WHERE "revokedAt" IS NULL) live, min("userId") owner
 FROM "RefreshToken" WHERE "createdAt">=$1 AND "userId" LIKE 'asr-vu-%' GROUP BY 1)
 SELECT count(*)::int families,count(distinct owner)::int users,count(*) FILTER(WHERE n<>2 OR hashes<>2 OR live<>0)::int invalid FROM families`,
    [marker],
  );
  const samples = hostLine()
    .slice(offset)
    .map((row) => row.trim().split(/\s+/).map(Number))
    .filter((r) => r.length >= 17);
  const cpu = samples.map((r) => 100 - r[14]);
  const host = {
    mean: cpu.reduce((a, b) => a + b, 0) / cpu.length,
    peak: Math.max(...cpu),
    minFreeGiB: Math.min(...samples.map((r) => r[3])) / 1048576,
  };
  const result = {
    name,
    code,
    profile,
    pool,
    host,
    audit,
    metrics: JSON.parse(output.trim()),
  };
  console.log("Stage", JSON.stringify(result));
  writeFileSync(
    "output/asr/" + name + ".json",
    JSON.stringify(result, null, 2),
  );
  assert.equal(code, 0);
  assert(samples.length > 0 && pool.connections <= pool.limit && !pool.missed);
  assert.deepEqual(audit, { families: cycles, users: vus, invalid: 0 });
  assert.equal(result.metrics.http_reqs.count, cycles * 6);
}
run(async (hash) => {
  mkdirSync("output/asr", { recursive: true });
  await db.query(
    `INSERT INTO "User"(id,email,"passwordHash","updatedAt") SELECT 'asr-vu-'||i,'vu'||i||'@example.com',$1,now() FROM generate_series(1,500)i ON CONFLICT (id) DO UPDATE SET "passwordHash"=EXCLUDED."passwordHash"`,
    [hash],
  );
  await start(0);
  for (const name of process.argv.slice(2)) await stage(name);
}).catch((e) => {
  console.error(
    e.name,
    e.code,
    e.stack
      ?.split("\n")
      .filter((l) => l.includes("asr-"))
      .slice(-3),
  );
  process.exitCode = 1;
});
