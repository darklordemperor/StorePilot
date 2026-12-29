// Run only through scripts/perf-run.ps1 bi after building the backend.
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { writeFileSync } = require('node:fs');
const url = new URL(process.env.DATABASE_URL);
assert.equal(url.pathname, '/perf_test');
assert(['localhost', '127.0.0.1'].includes(url.hostname));
process.env.THROTTLE_DISABLED = 'true';
process.env.LOG_LEVEL = 'silent';
const { Test } = require('@nestjs/testing');
const { JwtService } = require('@nestjs/jwt');
const { ValidationPipe } = require('@nestjs/common');
const { ExpressAdapter } = require('@nestjs/platform-express');
const { AppModule } = require('./dist/src/app.module');
const { PrismaService } = require('./dist/src/prisma/prisma.service');
const { Prisma } = require('./dist/src/generated/prisma/client');
const { dailySql } = require('./dist/src/statistics/sales-trends');
const { breakdownSql } = require('./dist/src/statistics/sales-breakdown');

const storeId = '00000000-0000-4000-8000-000000000001';
const other = '00000000-0000-4000-8000-000000000002';
const sid = randomUUID();
const day = 86400000;
const until = new Date('2025-07-01T00:00:00Z');

async function fixture(db) {
  assert.equal(await db.store.count(), 0);
  for (const id of [storeId, other]) {
    await db.store.create({
      data: {
        id,
        name: id,
        timezone: 'UTC',
        branches: {
          create: [
            { id: id + 'a', name: 'A' },
            { id: id + 'b', name: 'B' },
            { id: id + 'c', name: 'Idle' },
          ],
        },
      },
    });
  }
  const user = await db.user.create({
    data: {
      email: 'bi@example.test',
      passwordHash: 'unused',
      role: 'MANAGER',
      storeId,
      refreshTokens: {
        create: {
          familyId: sid,
          tokenHash: sid,
          expiresAt: new Date(Date.now() + 3600000),
        },
      },
    },
  });
  await db.customer.createMany({
    data: Array.from({ length: 50 }, (_, i) => ({
      id: 'c' + i,
      storeId,
      name: 'Private',
    })),
  });
  await db.product.createMany({
    data: [1, 2].map((i) => ({
      id: 'p' + i,
      name: 'Product ' + i,
      sku: 'SKU' + i,
      storeId,
      price: 50 / i,
    })),
  });
  await db.$executeRaw`
    INSERT INTO "SalesOrder"(id,"orderNumber","storeId","branchId","customerId","completedAt","createdAt","updatedAt","totalAmount","refundedAmount","discountAmount",subtotal)
    SELECT 'o'||n,'bi'||n,${storeId},${storeId}||CASE WHEN n%2=0 THEN 'a' ELSE 'b' END,
      CASE WHEN n%4<>0 THEN 'c'||(n%50) END,
      ts,ts,ts,135,CASE WHEN n%5=0 THEN 45 ELSE 0 END,15,150
    FROM (SELECT n, TIMESTAMP '2025-06-30 12:00' - (n/20)*INTERVAL '1 day' AS ts FROM generate_series(0,3599) n) f`;
  await db.$executeRaw`
    INSERT INTO "SalesOrderItem"(id,"salesOrderId","productId",quantity,"refundedQuantity","unitPrice","lineTotal")
    SELECT 'i'||n||'-'||p,'o'||n,'p'||p,2,CASE WHEN p=1 AND n%5=0 THEN 1 ELSE 0 END,50/p,100/p
    FROM generate_series(0,3599) n CROSS JOIN generate_series(1,2) p`;
  await db.salesOrder.create({
    data: {
      storeId: other,
      branchId: other + 'a',
      orderNumber: 'probe',
      completedAt: new Date(+until - day),
      totalAmount: 999,
    },
  });
  await db.$executeRaw`ANALYZE "SalesOrder"`;
  await db.$executeRaw`ANALYZE "SalesOrderItem"`;
  return { sub: user.id, email: user.email, role: user.role, sid };
}

async function open(payload) {
  const mod = await Test.createTestingModule({
    imports: [AppModule],
  }).compile();
  const app = mod.createNestApplication(new ExpressAdapter(), {
    logger: false,
  });
  app.useGlobalPipes(
    new ValidationPipe({
      transform: true,
      whitelist: true,
      validatorPackage: require('class-validator'),
      transformerPackage: require('class-transformer'),
    }),
  );
  app.setGlobalPrefix('api');
  await app.listen(0, '127.0.0.1');
  const token = app.get(JwtService, { strict: false }).sign(payload);
  return {
    app,
    base: await app.getUrl(),
    headers: {
      Authorization: 'Bearer ' + token,
      'Accept-Encoding': 'identity',
    },
  };
}

const cents = (value) => BigInt(value.replace('.', ''));
function reconcile(r, d) {
  const target = BigInt(252000 * d);
  const sum = (rows, key) => rows.reduce((v, row) => v + cents(row[key]), 0n);
  assert.equal(r.storeId, storeId);
  assert.equal(r.branches.length, 3);
  assert(!JSON.stringify(r).includes(other));
  assert.equal(r.series.length, d);
  for (const v of [
    cents(r.current.net),
    cents(r.previous.net),
    sum(r.series, 'net'),
    sum(r.branches, 'current'),
    sum(r.branches, 'previous'),
    sum(r.bySales, 'net'),
    sum(r.byUnits, 'net'),
    cents(r.productNet),
    cents(r.customers.guestNet) + cents(r.customers.identifiedNet),
  ])
    assert.equal(v, target);
  assert.equal(r.customers.guestOrders, 5 * d);
  assert.equal(r.byUnits[0].id, 'p2');
  assert.equal(r.bySales[0].id, 'p1');
}

async function measure(server, path, d) {
  const start = performance.now();
  const response = await fetch(server.base + path, { headers: server.headers });
  const body = await response.arrayBuffer();
  const ms = Number((performance.now() - start).toFixed(2));
  assert.equal(response.status, 200);
  reconcile(JSON.parse(Buffer.from(body).toString()), d);
  return { ms, bytes: body.byteLength };
}

async function run(db, payload, d) {
  const start = new Date(+until - d * day),
    from = new Date(+start - d * day);
  const path =
    '/api/statistics/sales-trends?startDate=' +
    start.toISOString().slice(0, 10) +
    '&endDate=2025-06-30';
  const cold = [],
    warm = [];
  for (let i = 0; i < 20; i++) {
    const server = await open(payload);
    try {
      cold.push(await measure(server, path, d));
      if (i === 19) {
        for (let j = 0; j < 40; j++) warm.push(await measure(server, path, d));
        const denied = await fetch(server.base + path + '&storeId=' + other, {
          headers: server.headers,
        });
        assert.equal(denied.status, 403);
        await denied.text();
      }
    } finally {
      await server.app.close();
    }
  }
  const plans = {};
  for (const [key, sql] of Object.entries({
    daily: dailySql(storeId, 'UTC', from, until),
    breakdown: breakdownSql(storeId, from, start, until),
  })) {
    const rows = await db.$queryRaw(
      Prisma.sql`EXPLAIN (ANALYZE,BUFFERS) ${sql}`,
    );
    plans[key] = rows.map((r) => r['QUERY PLAN']);
  }
  const p95 = (rows) =>
    rows.map((s) => s.ms).sort((a, b) => a - b)[
      Math.ceil(rows.length * 0.95) - 1
    ];
  const result = {
    days: d,
    coldP95: p95(cold),
    warmP95: p95(warm),
    bytes: warm[0].bytes,
  };
  console.log(result);
  return { ...result, cold, warm, plans };
}
async function main() {
  const db = new PrismaService();
  try {
    const payload = await fixture(db);
    const reports = [];
    for (const d of [1, 30, 90]) reports.push(await run(db, payload, d));
    writeFileSync(
      '../docs/performance/measurements-bi-10.json',
      JSON.stringify(reports, null, 2) + '\n',
    );
    assert(
      reports.every((r) => r.coldP95 < 300 && r.warmP95 < 300),
      'Investigate slow windows',
    );
  } finally {
    await db.$disconnect();
  }
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
