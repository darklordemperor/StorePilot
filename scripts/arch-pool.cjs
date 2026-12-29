// Serial direct and transaction-pool tests. No customer data is logged.
const assert = require('node:assert/strict');
const { setTimeout: sleep } = require('node:timers/promises');
const url = new URL(process.env.STOREPILOT_TEST_DATABASE_URL);
assert(
  url.hostname === '127.0.0.1' &&
    url.pathname.endsWith('_test') &&
    !url.search &&
    process.env.DATABASE_URL === process.env.STOREPILOT_TEST_DATABASE_URL,
);
Object.assign(process.env, {
  DB_POOL_ROLE: 'api',
  DB_POOL_MAX: '4',
  DB_API_REPLICAS: '3',
  DB_WORKER_REPLICAS: '2',
  WORKER_DB_POOL_MAX: '4',
  DB_SCHEDULED_REPLICAS: '1',
  SCHEDULED_DB_POOL_MAX: '2',
  DB_POOL_IDLE_MS: '2000',
  DB_POOL_CONNECT_TIMEOUT_MS: '500',
  DB_STATEMENT_TIMEOUT_MS: '3000',
  OBS_BUSINESS_ENABLED: 'false',
});
const {
  PrismaService,
} = require('../nestbackend/dist/src/prisma/prisma.service.js');
const percentile = (arr, p) =>
  +arr
    .slice()
    .sort((a, b) => a - b)
    [Math.ceil(arr.length * p) - 1].toFixed(3);
async function budgetCheck() {
  const instances = [],
    leases = [];
  try {
    for (const role of ['api', 'api', 'api', 'worker', 'worker', 'scheduled']) {
      process.env.DB_POOL_ROLE = role;
      const db = new PrismaService();
      instances.push(db);
      await db.onModuleInit();
      for (let i = 0; i < db.poolLimit; i++)
        leases.push(await db.pool.connect());
    }
    const ids = new Set(leases.map((c) => c.processID));
    assert.equal(ids.size, 22);
    assert.equal(ids.size, instances[0].budget.planned);
    const {
      rows: [count],
    } = await leases[0].query(
      'SELECT count(*)::int AS used FROM pg_stat_activity WHERE pid=ANY($1::int[])',
      [[...ids]],
    );
    assert.equal(count.used, 22);
    console.log('Physical PostgreSQL sessions held', count.used);
  } finally {
    leases.forEach((c) => c.release());
    for (const db of instances) await db.onModuleDestroy();
  }
}
async function main() {
  if (process.argv.includes('--budget')) return budgetCheck();
  const db = new PrismaService();
  const pool = db.pool;
  const soak = process.argv.includes('--soak');
  try {
    await db.onModuleInit();
    const settings = (
      await pool.query(
        "SELECT current_setting('TimeZone') as zone,current_setting('statement_timeout') as deadline",
      )
    ).rows[0];
    assert.equal(settings.zone, 'UTC');
    assert.equal(settings.deadline, '3s');
    await db.$transaction(async (tx) => {
      const [a] = await tx.$queryRawUnsafe('SELECT pg_backend_pid() pid');
      const [b] = await tx.$queryRawUnsafe('SELECT pg_backend_pid() pid');
      assert.equal(a.pid, b.pid);
    });
    const held = [];
    let bound;
    try {
      while (held.length < 4) held.push(await pool.connect());
      const t = performance.now();
      await assert.rejects(pool.query('SELECT 1'), /timeout/i);
      bound = Math.round(performance.now() - t);
      assert(bound >= 400 && bound < 1500);
    } finally {
      held.forEach((c) => c.release());
    }
    await pool.query('SELECT 1');
    const waits = [],
      latencies = [];
    let peak = 0;
    const start = performance.now(),
      duration = soak ? 1800000 : 12000;
    async function worker() {
      while (performance.now() - start < duration) {
        const t = performance.now();
        const c = await pool.connect();
        waits.push(performance.now() - t);
        try {
          peak = Math.max(peak, pool.totalCount);
          assert(peak <= db.poolLimit);
          await c.query(
            'SELECT count(*) FROM (SELECT id FROM "SalesOrder" ORDER BY id DESC LIMIT 20) page',
          );
        } finally {
          c.release();
        }
        latencies.push(performance.now() - t);
        if (soak) await sleep(250);
      }
    }
    await Promise.all(Array.from({ length: soak ? 4 : 8 }, worker));
    const elapsed = (performance.now() - start) / 1000;
    const p95 = percentile(waits, 0.95);
    assert(p95 < 50);
    assert.equal(pool.totalCount, pool.idleCount);
    await sleep(3500);
    assert.equal(pool.totalCount, 0);
    assert.equal(pool.waitingCount, 0);
    console.log(
      JSON.stringify({
        elapsed,
        requests: waits.length,
        rps: +(waits.length / elapsed).toFixed(1),
        waitP95: p95,
        queryP95: percentile(latencies, 0.95),
        saturationMs: bound,
        peak,
        idleAfter: pool.totalCount,
        queuedAfter: pool.waitingCount,
        planned: db.budget.planned,
        settings,
      }),
    );
  } finally {
    await db.onModuleDestroy();
  }
  await assert.rejects(pool.query('SELECT 1'), /end/i);
}
main().catch((e) => {
  console.error(
    e.name,
    String(e.message).replaceAll(url.password, '***').slice(0, 150),
  );
  process.exitCode = 1;
});
