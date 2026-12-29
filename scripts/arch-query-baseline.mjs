// Use an otherwise idle, disposable CRM scale fixture. Do not reset shared counters.
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { capture, explain, writeCosts } from './arch-plans.mjs';
import { createRequire } from 'node:module';
import { Client } from './finance-audit.mjs';

const connectionString = process.env.STOREPILOT_TEST_DATABASE_URL;
assert(connectionString && connectionString === process.env.DATABASE_URL);
const url = new URL(connectionString);
assert(
  url.hostname === '127.0.0.1' && url.pathname.endsWith('_test') && !url.search,
);
Object.assign(process.env, {
  JWT_SECRET: randomUUID(),
  JOB_PROCESSING_ENABLED: 'false',
  OBS_BUSINESS_ENABLED: 'false',
  REDIS_URL: '',
  THROTTLE_DISABLED: 'true',
});
const require = createRequire(
  new URL('../nestbackend/package.json', import.meta.url),
);
const { Test } = require('@nestjs/testing');
const { AppModule } = require('./dist/src/app.module.js');
const { apiValidation } = require('./dist/src/common/api-validation.js');
const pg = new Client({ connectionString });

async function snapshot() {
  const { rows } = await pg.query(`
    SELECT queryid::text AS id, calls::int, total_exec_time AS ms, query
    FROM public.pg_stat_statements
    WHERE dbid=(SELECT oid FROM pg_database WHERE datname=current_database())
      AND userid=(SELECT oid FROM pg_roles WHERE rolname=current_user)
      AND toplevel AND query ~* '^\\s*(select|with)\\M'
      AND query NOT ILIKE '%pg_stat_statements%'`);
  return new Map(rows.map((r) => [r.id, r]));
}

async function measure(root, app) {
  const {
    rows: [fixture],
  } = await pg.query(`
    SELECT u."storeId" AS store, b.id AS branch,
      (SELECT id FROM "Customer" WHERE "storeId"=u."storeId" AND name='ScaleCRM 0') AS buyer,
      (SELECT count(*)::int FROM "SalesOrder" WHERE "orderNumber" LIKE 'ScaleCRM-%') AS orders
    FROM "User" u JOIN "Branch" b ON b."storeId"=u."storeId"
    WHERE u.email='manager@storepilot.local' AND b.name='ScaleCRM'`);
  assert(
    fixture?.buyer && fixture.orders >= 1_000_000,
    'Run crm-scale.mjs first',
  );
  if (process.argv.includes('--extend-stock')) {
    const { PrismaService } = require('./dist/src/prisma/prisma.service.js');
    const {
      InventoryDomainService,
    } = require('./dist/src/inventory/inventory-domain.service.js');
    const db = app.get(PrismaService);
    const inventory = app.get(InventoryDomainService);
    const { id } = await db.user.findFirstOrThrow({
      where: { email: 'manager@storepilot.local' },
      select: { id: true },
    });
    await db.$transaction(
      async (tx) => {
        for (let i = 0; i < 60; i++) {
          const sku = 'ARCH01-' + i,
            storeId = fixture.store;
          const { id: productId } = await tx.product.create({
            data: { sku, name: sku, storeId, price: 10, cost: 2 },
          });
          await inventory.createBalance(
            tx,
            { productId, branchId: fixture.branch, quantity: 10 },
            id,
          );
        }
      },
      { timeout: 30000 },
    );
  }
  const login = await fetch(root + '/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email: 'manager@storepilot.local',
      password: 'password123',
    }),
  });
  assert(login.ok, 'Manager login failed');
  const headers = {
    Authorization: 'Bearer ' + (await login.json()).accessToken,
  };
  const storeId = fixture.store,
    branchId = fixture.branch,
    customerId = fixture.buyer;
  const routes = [
    ...[
      'sales-orders',
      'customers',
      'stock-movements',
      'inventory-stock',
    ].flatMap((path) => [5, 50].map((limit) => [path, { storeId, limit }])),
    ...[
      'sales-orders/summary',
      'statistics/executive-summary',
      'statistics/inventory-valuation',
      'customers/directory',
      'finance',
      'crm/report',
    ].map((path) => [path, { storeId }]),
    ['statistics/forecast', { storeId, branchId }],
    ['supply/plan', { storeId, branchId }],
    ['crm/profile', { customerId, days: 365 }],
    ['crm/benefits', { customerId, storeId }],
  ];
  const plans = process.argv.includes('--plans');
  const samples = new Map(),
    hashes = {};
  const totals = new Map(),
    queriesPerRequest = {},
    pageRows = {};
  const execution = {};
  for (let round = 0; round < (plans ? 10 : 3); round++) {
    for (const [path, params] of routes) {
      const target = ['crm/report', 'statistics/executive-summary'].includes(
        path,
      );
      if (round >= 3 && !target) continue;
      const label = path + (params.limit ? '/' + params.limit : '');
      const before = await snapshot();
      const stop =
        plans && round === 0 ? capture(Client, path, samples) : () => {};
      const res = await fetch(
        root + '/' + path + '?' + new URLSearchParams(params),
        { headers },
      );
      stop();
      assert(res.ok, label + ' HTTP ' + res.status);
      const data = await res.json();
      const after = await snapshot();
      if (
        round === 0 &&
        (params.limit ||
          ['crm/report', 'statistics/executive-summary'].includes(path))
      ) {
        hashes[label] = createHash('sha256')
          .update(JSON.stringify(data))
          .digest('hex');
        if (
          params.limit === 5 &&
          ['sales-orders', 'customers'].includes(path)
        ) {
          const next = await fetch(
            root +
              '/' +
              path +
              '?' +
              new URLSearchParams({ ...params, cursor: data.at(-1).id }),
            { headers },
          );
          assert(next.ok);
          const tail = await next.json();
          assert.equal(new Set([...data, ...tail].map((x) => x.id)).size, 10);
          hashes[label + '/cursor'] = createHash('sha256')
            .update(JSON.stringify(tail))
            .digest('hex');
        }
      }
      if (params.limit) {
        assert(Array.isArray(data), label + ' expected a list');
        if (plans) assert.equal(data.length, params.limit, label);
        (pageRows[label] ??= []).push(data.length);
      }
      let count = 0,
        targetMs = 0;
      for (const [id, current] of after) {
        const previous = before.get(id);
        const calls = current.calls - (previous?.calls ?? 0);
        if (!calls) continue;
        const ms = current.ms - (previous?.ms ?? 0);
        if (
          target &&
          /"SalesOrder(Item|Payment)?"|"SalesRefund"/.test(current.query)
        )
          targetMs += ms;
        assert(calls > 0 && ms >= 0, 'Statement counters reset during run');
        // Keep only relation names, never the query text or parameter values.
        const relations = [
          ...new Set(
            Array.from(
              current.query.matchAll(
                /\b(?:FROM|JOIN)\s+(?:"public"\.)?"([A-Za-z_]+)"/gi,
              ),
              (match) => match[1],
            ),
          ),
        ];
        const total = totals.get(id) ?? {
          id,
          relations,
          calls: 0,
          ms: 0,
          routes: [],
        };
        total.calls += calls;
        total.ms += ms;
        if (!total.routes.includes(label)) total.routes.push(label);
        totals.set(id, total);
        count += calls;
      }
      (queriesPerRequest[label] ??= []).push(count);
      if (target && round > 0)
        (execution[path] ??= []).push(+targetMs.toFixed(3));
    }
  }
  const top = [...totals.values()]
    .sort((a, b) => b.ms - a.ms)
    .slice(0, 20)
    .map((r) => ({
      ...r,
      ms: +r.ms.toFixed(3),
      meanMs: +(r.ms / r.calls).toFixed(3),
    }));
  assert.equal(top.length, 20);
  console.log(
    JSON.stringify(
      {
        orders: fixture.orders,
        pageRows,
        queriesPerRequest,
        hashes,
        execution,
        top,
        plans: plans ? await explain(pg, samples) : undefined,
        writes: plans ? await writeCosts(pg, fixture) : undefined,
      },
      null,
      2,
    ),
  );
}

await pg.connect();
pg.serverVersion = (
  await pg.query('show server_version_num')
).rows[0].server_version_num;
let app;
try {
  app = (
    await Test.createTestingModule({ imports: [AppModule] }).compile()
  ).createNestApplication({ logger: false });
  app.setGlobalPrefix('api');
  app.useGlobalPipes(apiValidation);
  await app.listen(0, '127.0.0.1');
  await measure((await app.getUrl()) + '/api', app);
} finally {
  await app?.close();
  await pg.end();
}
