// Local mixed workload. Refuse non-fixture targets and keep auth data out of reports.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { setTimeout as sleep } from 'node:timers/promises';
import { audit, Client } from './finance-audit.mjs';
const connectionString = process.env.STOREPILOT_TEST_DATABASE_URL;
const url = new URL(connectionString);
assert(
  connectionString === process.env.DATABASE_URL &&
    url.hostname === '127.0.0.1' &&
    !url.search &&
    url.pathname === '/pilot_arch10_test',
);
const stage = process.argv[2];
const profiles = {
  check: [1, 0.1],
  smoke: [5, 1],
  baseline: [10, 3],
  load: [25, 5],
  stress: [50, 5],
  spike: [100, 1],
  soak: [20, 30],
  recovery: [20, 5],
};
assert(Object.hasOwn(profiles, stage));
const [vus, minutes] = profiles[stage];
Object.assign(process.env, {
  JWT_SECRET: randomUUID(),
  REDIS_URL: '',
  THROTTLE_DISABLED: 'true',
  OBS_BUSINESS_ENABLED: 'false',
  JOB_PROCESSING_ENABLED: 'false',
  OUTBOX_ENABLED:'true',
  DB_POOL_MAX: '8',
  DB_POOL_CONNECT_TIMEOUT_MS: '1000',
});
const require = createRequire(
  new URL('../nestbackend/package.json', import.meta.url),
);
const { Test } = require('@nestjs/testing');
const { AppModule } = require('./dist/src/app.module.js');
const { apiValidation } = require('./dist/src/common/api-validation.js');
const { CacheService } = require('./dist/src/common/scale/cache.service.js');
const { PrismaService } = require('./dist/src/prisma/prisma.service.js');
const { EventsService } = require('./dist/src/events/events.service.js');
const pg = new Client({ connectionString });
const run = 'A10-' + randomUUID() + '-';
const pct = (arr, p) =>
  arr.length
    ? +arr
        .slice()
        .sort((a, b) => a - b)
        [Math.ceil(p * arr.length) - 1].toFixed(3)
    : null;
const summary = (values) => ({
  count: values.length,
  p95: pct(values, 0.95),
  p99: pct(values, 0.99),
});
const app = (
  await Test.createTestingModule({ imports: [AppModule] }).compile()
).createNestApplication({ logger: false });
app.setGlobalPrefix('api');
app.useGlobalPipes(apiValidation);
const { ApiExceptionFilter } = require('./dist/src/common/filters/api-exception.filter.js');
app.useGlobalFilters(new ApiExceptionFilter());
const { RequestBudget } = require('./dist/src/common/scale/resilience.js');
app.useGlobalGuards(new RequestBudget(app.get(PrismaService).poolLimit));
await pg.connect();
try {
  await app.listen(0, '127.0.0.1');
  const startId=(await pg.query('SELECT coalesce(max(id),0) id FROM "DomainEvent"')).rows[0].id;
  const root = (await app.getUrl()) + '/api/';
  const {
    rows: [scope],
  } = await pg.query(`SELECT b.id AS branch,b."storeId" AS store,
 (SELECT id FROM "Customer" WHERE "storeId"=b."storeId" AND name='ARCH10-0-base-1') AS buyer
 FROM "Branch" b JOIN "User" u ON u."storeId"=b."storeId" WHERE b.name='ARCH10-0' AND u.email='manager@storepilot.local'`);
  assert(scope?.buyer);
  const { branch: branchId, store: storeId, buyer } = scope;
  const products = (
    await pg.query(
      `SELECT id FROM "Product" WHERE "storeId"=$1 AND sku LIKE 'ARCH10-%' ORDER BY sku`,
      [storeId],
    )
  ).rows;
  assert.equal(products.length, 4);
  const db = app.get(PrismaService),
    cache = app.get(CacheService);
  const events = new Map();
  const subscription = app
    .get(EventsService)
    .stream(storeId, 0)
    .subscribe(({ type, data }) => {
      if (type === 'SALE_COMPLETED')
        events.set(data.payload.orderId, performance.now());
    });
  let token, renewAt, pending;
  const headers = { 'Content-Type': 'application/json' };
  async function login() {
    const r = await fetch(root + 'auth/login', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        email: 'manager@storepilot.local',
        password: 'password123',
      }),
    });
    assert.equal(r.status, 201);
    token = (await r.json()).accessToken;
    renewAt = Date.now() + 600000;
  }
  await login();
  async function request(path, body) {
    const r = await fetch(root + path, {
      headers: { ...headers, Authorization: 'Bearer ' + token },
      method: body ? 'POST' : 'GET',
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(10000),
    });
    const data = await r.json();
    if (!r.ok)
      throw Error(path.split('?')[0] + ' ' + r.status + ' ' + data.code);
    return data;
  }
  const day = new Date().toISOString().slice(0, 10);
  const branchReport =
    'statistics/branch-performance?storeId=' +
    storeId +
    '&startDate=' +
    day +
    '&endDate=' +
    day;
  const cacheStart = await cache.snapshot();
  for (let i = 0; i < 30; i++) await request(branchReport);
  const cacheEnd = await cache.snapshot();
  const hitRatio = (cacheEnd.l1_hits - cacheStart.l1_hits) / 30;
  const samples = {},
    eventMs = [],
    failures = [],
    queue = [],
    checkoutIds = new Set();
  const routes = [
    'checkout',
    'products',
    'orders',
    'inventory',
    'dashboard',
    'crm',
    'products',
    'stock',
    'orders',
    'checkout',
    'other',
    'inventory',
    'refund',
    'dashboard',
    'products',
    'checkout',
    'orders',
    'crm',
    'inventory',
    'dashboard',
  ];
  const reads = {
    products: 'products?limit=20',
    inventory: 'inventory-stock?limit=20',
    orders: 'sales-orders?limit=20',
    dashboard: branchReport,
    crm: 'crm/profile?days=365&customerId=' + buyer,
    other: 'customers?limit=20',
  };
  const execStart = performance.now(),
    deadline = execStart + minutes * 60000;
  let issued = 0,
    refunds = 0,
    stocks = 0,
    stop = false,
    recovery;
  const pace = stage === 'check' ? 120 : 2000;
  async function worker(i) {
    await sleep((i * pace) / vus);
    while (!stop && performance.now() < deadline) {
      if (Date.now() > renewAt)
        await (pending ??= login().finally(() => {
          pending = null;
        }));
      const index = issued++,
        route = routes[index % 20],
        productId = products[(index + i) % 4].id;
      const t = performance.now();
      try {
        if (route === 'checkout') {
          const sale = await request('sales-orders', {
            branchId,
            storeId,
            orderNumber: run + index,
            idempotencyKey: randomUUID(),
            items: [{ productId, quantity: 1 }],
          });
          assert(sale.id && sale.items?.[0]?.id && !checkoutIds.has(sale.id));
          checkoutIds.add(sale.id);
          queue.push(sale);
          if (events.has(sale.id)) eventMs.push(events.get(sale.id) - t);
        } else if (route === 'refund') {
          // The first refund can overlap the first checkout during a spike.
          // Include prerequisite wait time in the reported refund latency.
          while (!queue.length && performance.now() - t < 2000) await sleep(5);
          const sale = queue.shift();
          assert(sale, 'No completed checkout available for refund');
          await request('sales-orders/' + sale.id + '/refunds', {
            refundId: randomUUID(),
            items: [{ salesOrderItemId: sale.items[0].id, quantity: 1 }],
          });
          refunds++;
        } else if (route === 'stock') {
          await request('stock-movements', {
            type: 'IN',
            productId,
            branchId,
            quantity: 1,
            note: run + index,
          });
          stocks++;
        } else await request(reads[route]);
      } catch (e) {
        failures.push({ route, message: e.message.slice(0, 100) });
        if (failures.length >= 3) stop = true;
      } finally {
        (samples[route] ??= []).push(performance.now() - t);
      }
      await sleep(Math.max(0, pace - (performance.now() - t)));
    }
  }
  async function fault() {
    if (stage !== 'recovery') return;
    await sleep(minutes * 30000);
    // Terminate one idle performance-test session only. Do not interrupt a write.
    const client = await db.pool.connect();
    const pid = client.processID;
    client.release(true);
    const t = performance.now();
    await request(reads.products);
    recovery = {
      connectionRetired: !!pid,
      nextReadMs: +(performance.now() - t).toFixed(2),
    };
  }
  await Promise.all([
    ...Array.from({ length: vus }, (_, i) => worker(i)),
    fault(),
  ]);
  const elapsed = (performance.now() - execStart) / 1000;
  subscription.unsubscribe();
  await sleep(2100);
  const durable=(await pg.query(`SELECT count(*)::int events,count(i.event)::int consumed,
  count(*) FILTER(WHERE e.kind='SALE_COMPLETED')::int sales,
  count(*) FILTER(WHERE e.kind='SALE_REFUNDED')::int refunds,
  count(*) FILTER(WHERE e.kind='STOCK_CHANGED')::int stock,
  percentile_disc(0.95) WITHIN GROUP(ORDER BY extract(epoch from e.delivered-e.created)*1000)::float8 p95
  FROM "DomainEvent" e LEFT JOIN "EventInbox" i ON e.id=i.event AND i.consumer='activity-v1' WHERE e.id>$1`,[startId])).rows[0];
  const scopes = await audit(pg, { store: storeId, branch: branchId });
  const {
    rows: [ledger],
  } = await pg.query(
    `SELECT count(*)::int AS orders,count(DISTINCT "idempotencyKey")::int AS keys,
 count(*) FILTER (WHERE status='REFUNDED')::int AS refunds FROM "SalesOrder" WHERE "branchId"=$1 AND "orderNumber" LIKE $2`,
    [branchId, run + '%'],
  );
  const {
    rows: [stock],
  } = await pg.query(
    `SELECT count(*)::int AS moves FROM "StockMovement" WHERE "branchId"=$1 AND note LIKE $2`,
    [branchId, run + '%'],
  );
  const pool = (await db.pool.waits.get()).values.filter(
    (x) => x.labels.result === 'ok' && x.metricName.endsWith('_bucket'),
  );
  const poolWaitBelow50 =
    pool.find((x) => Number(x.labels.le) === 0.05)?.value / pool.at(-1)?.value;
  const overall = summary(Object.values(samples).flat());
  const checks = {
    errors: failures.length / issued < 0.001,
    balanced: !scopes.count,
    unique:
      ledger.orders === checkoutIds.size &&
      ledger.keys === ledger.orders &&
      ledger.refunds === refunds &&
      stock.moves === stocks,
    cache: hitRatio >= 0.85,
    pool: poolWaitBelow50 >= 0.95,
    durable: durable.events>0&&durable.events===durable.consumed&&durable.sales===checkoutIds.size&&durable.refunds===refunds&&durable.stock===stocks+refunds+checkoutIds.size&&durable.p95!==null&&durable.p95<2000,
    localEvents:
      eventMs.length === checkoutIds.size && pct(eventMs, 0.95) < 2000,
    latency:
      (!['load', 'stress', 'soak'].includes(stage) || overall.p95 < 300) &&
      (stage !== 'load' || overall.p99 < 600),
  };
  console.log(
    JSON.stringify({
      stage,
      vus,
      elapsed,
      issued,
      overall,
      byRoute: Object.fromEntries(
        Object.entries(samples).map(([k, v]) => [k, summary(v)]),
      ),
      ledger,
      stocks,
      refunds,
      findings: scopes.count,
      durable,
      localEvents: summary(eventMs),
      cacheHits: cacheEnd.l1_hits - cacheStart.l1_hits,
      poolWaitBelow50,
      recovery,
      failures,
      checks,
    }),
  );
  if (!Object.values(checks).every(Boolean)) process.exitCode = 1;
} finally {
  await app.close();
  await pg.end();
}
