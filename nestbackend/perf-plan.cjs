const { PrismaService } = require('./dist/src/prisma/prisma.service');
const {
  getBranchPerformance,
} = require('./dist/src/statistics/branch-performance');
const { Prisma } = require('./dist/src/generated/prisma/client');
const assert = require('node:assert/strict');
assert.equal(new URL(process.env.DATABASE_URL).pathname, '/perf_test');
const db = new PrismaService();
const date = new Date().toISOString().slice(0, 10);
getBranchPerformance(
  {
    store: db.store,
    $transaction: async ([setting, plan]) => db.$transaction([setting, plan]),
    $executeRaw: (strings, ...params) => db.$executeRaw(strings, ...params),
    $queryRaw: (strings, ...params) => {
      const sql = Prisma.sql(strings, ...params);
      return db.$queryRaw(Prisma.sql`EXPLAIN (ANALYZE,BUFFERS) ${sql}`);
    },
  },
  {
    storeId: '00000000-0000-4000-8000-000000000001',
    startDate: date,
    endDate: date,
  },
)
  .then(({ branches }) =>
    console.log(branches.map((r) => r['QUERY PLAN']).join('\n')),
  )
  .finally(() => db.$disconnect());
