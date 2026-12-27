// Run in nestbackend after db:generate and build. Never connect to the app database.
const { execFileSync } = require('node:child_process');
const { gzipSync } = require('node:zlib');
const assert = require('node:assert/strict');
const docker = (...args) =>
  execFileSync('docker', args, { encoding: 'utf8' }).trim();
const password = require('node:crypto').randomUUID();
async function run() {
  const id = docker(
    'run',
    '--rm',
    '-d',
    '-p',
    '127.0.0.1::5432',
    '-e',
    'POSTGRES_PASSWORD=' + password,
    'postgres:16-alpine',
  );
  let db;
  try {
    const port = docker('port', id, '5432/tcp').split(':').pop();
    assert.match(port, /^\d+$/);
    process.env.DATABASE_URL =
      'postgresql://postgres:' + password + '@127.0.0.1:' + port + '/postgres';
    for (let i = 0; i < 60; i++) {
      await new Promise((resolve) => setTimeout(resolve, 500));
      if (
        require('node:child_process').spawnSync('docker', [
          'exec',
          id,
          'pg_isready',
          '-h',
          '127.0.0.1',
          '-U',
          'postgres',
        ]).status === 0
      )
        break;
    }
    execFileSync(
      process.execPath,
      [
        require('node:path').join(
          require.resolve('prisma/package.json'),
          '../build/index.js',
        ),
        'db',
        'push',
      ],
      {
        stdio: 'inherit',
      },
    );
    execFileSync(
      'docker',
      ['exec', '-i', id, 'psql', '-v', 'ON_ERROR_STOP=1', '-U', 'postgres'],
      {
        stdio: ['pipe', 'inherit', 'inherit'],
        input: `
INSERT INTO "Store" (id,name,"updatedAt") VALUES ('s','Demo',now());
INSERT INTO "Category" (id,name,"storeId","updatedAt") VALUES ('c','Drinks','s',now());
INSERT INTO "Branch" (id,name,"storeId","updatedAt") SELECT 'b'||n,'Branch '||n,'s',now() FROM generate_series(1,50)n;
INSERT INTO "Product" (id,name,sku,"storeId","categoryId","updatedAt") SELECT 'p'||n,'Drink '||n,'SKU'||n,'s','c',now() FROM generate_series(1,10000)n;
INSERT INTO "InventoryStock" (id,"productId","branchId",quantity,"updatedAt") SELECT p.id||b.id,p.id,b.id,2,now() FROM "Product" p CROSS JOIN "Branch" b;
ANALYZE;
EXPLAIN ANALYZE SELECT "productId", SUM(quantity) FROM "InventoryStock" WHERE "productId" IN (SELECT id FROM "Product" WHERE "storeId"='s' ORDER BY "createdAt" DESC,id DESC LIMIT 50) GROUP BY "productId";
`,
      },
    );
    db = new (require('./dist/src/prisma/prisma.service').PrismaService)();
    const service =
      new (require('./dist/src/products/products.service').ProductsService)(db);
    const before = async () =>
      (
        await db.product.findMany({
          where: { storeId: 's' },
          take: 50,
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          include: {
            store: true,
            category: true,
            inventoryStock: { select: { quantity: true } },
          },
        })
      ).map(({ inventoryStock, ...p }) => ({
        ...p,
        stock: inventoryStock.reduce((n, r) => n + r.quantity, 0),
      }));
    const after = () => service.findAll({ storeId: 's', page: 1, limit: 50 });
    const times = { before: [], after: [] };
    for (let i = 0; i < 55; i++) {
      for (const fn of i % 2 ? [before, after] : [after, before]) {
        const start = performance.now();
        const rows = await fn();
        if (i >= 5) times[fn.name].push(performance.now() - start);
        assert.equal(rows.length, 50);
        assert.ok(rows.every((r) => r.stock === 100));
        if (!i) {
          const body = Buffer.from(JSON.stringify(rows));
          console.log(fn.name, {
            bytes: body.length,
            gzip: gzipSync(body).length,
          });
        }
      }
    }
    for (const [key, list] of Object.entries(times)) {
      list.sort((a, b) => a - b);
      console.log(key, { p50: list[24], p95: list[47] });
    }
  } finally {
    try {
      await db?.$disconnect();
    } finally {
      docker('stop', '-t', '1', id);
    }
  }
}
run().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
