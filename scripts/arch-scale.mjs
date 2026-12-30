// Append balanced synthetic history only to the dedicated capacity database.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { Client } from './finance-audit.mjs';
const require = createRequire(
  new URL('../nestbackend/package.json', import.meta.url),
);
const { PrismaService } = require('./dist/src/prisma/prisma.service.js');
const {
  InventoryDomainService,
} = require('./dist/src/inventory/inventory-domain.service.js');
const connectionString = process.env.STOREPILOT_TEST_DATABASE_URL;
const url = new URL(connectionString);
assert(
  url.hostname === '127.0.0.1' &&
    url.pathname === '/pilot_arch10_test' &&
    !url.search &&
    connectionString === process.env.DATABASE_URL,
);
const phase = process.argv[2];
assert(['base', 'large'].includes(phase));
const large = phase === 'large',
  lines = large ? 4 : 1,
  buyers = large ? 1500 : 1000;
const db = new Client({ connectionString });
const prisma = new PrismaService(),
  stock = new InventoryDomainService();
await db.connect();
try {
  const {
    rows: [user],
  } = await db.query(
    `SELECT id,"storeId" FROM "User" WHERE email='manager@storepilot.local'`,
  );
  assert(user);
  const baseCount = await db.query(
    `SELECT count(*)::int n FROM "Branch" WHERE name LIKE 'ARCH10-%'`,
  );
  if (large) assert.equal(baseCount.rows[0].n, 100);
  for (let i = 0; i < 100; i++) {
    const label = 'ARCH10-' + i;
    const {
      rows: [existing],
    } = await db.query(`SELECT id,"storeId" FROM "Branch" WHERE name=$1`, [
      label,
    ]);
    const branch =
      existing ??
      (await prisma.$transaction(async (tx) => {
        const storeId =
          i === 0
            ? user.storeId
            : (await tx.store.create({ data: { name: label } })).id;
        const b = await tx.branch.create({ data: { storeId, name: label } });
        const actor =
          i === 0
            ? user
            : await tx.user.create({
                data: {
                  name: label,
                  email: label + '@example.invalid',
                  storeId,
                  isBanned: true,
                  passwordHash: 'disabled-fixture',
                },
                select: { id: true },
              });
        for (let k = 1; k <= 4; k++) {
          const p = await tx.product.create({
            data: {
              storeId,
              name: label + '-' + k,
              sku: 'ARCH10-' + k,
              price: 50,
              cost: 20,
            },
          });
          await stock.createBalance(
            tx,
            { branchId: b.id, productId: p.id, quantity: 100000 },
            actor.id,
          );
        }
        return b;
      }));
    const prefix = label + '-' + phase + '-';
    if (
      (
        await db.query(
          'SELECT 1 FROM "SalesOrder" WHERE "storeId"=$1 AND "orderNumber"=$2',
          [branch.storeId, prefix + '1'],
        )
      ).rowCount
    )
      continue;
    await db.query('BEGIN');
    const products = (
      await db.query(
        `SELECT id FROM "Product" WHERE "storeId"=$1 AND sku like 'ARCH10-%' ORDER BY sku`,
        [branch.storeId],
      )
    ).rows.map((x) => x.id);
    assert.equal(products.length, 4);
    // Historical IN and SALE entries cancel. Current balances were opened by InventoryDomainService.
    await db.query(
      `INSERT INTO "StockMovement"(id,type,quantity,"branchId","productId","createdAt")
    SELECT gen_random_uuid(),'IN',10000,$1,p,now()-interval '400 days' FROM unnest($2::text[]) p`,
      [branch.id, products.slice(0, lines)],
    );
    await db.query(
      `WITH buyers AS (
    INSERT INTO "Customer"(id,name,"storeId","updatedAt")
    SELECT gen_random_uuid(),$3::text||n,$1,now() FROM generate_series(1,$4::int)n RETURNING id,name
  ), orders AS (
    INSERT INTO "SalesOrder"(id,"storeId","branchId","customerId","orderNumber",subtotal,"totalAmount","createdAt","completedAt","updatedAt")
    SELECT gen_random_uuid(),$1,$2,b.id,$3::text||n,$5::int*50,$5::int*50,dt,dt,now()
    FROM generate_series(1,10000)n JOIN buyers b ON b.name=$3::text||(((n-1)%$4::int)+1)
    CROSS JOIN LATERAL (SELECT now()-(1+n%365)*interval '1 day' dt) d
    RETURNING id,"createdAt"
  ), items AS (
    INSERT INTO "SalesOrderItem"(id,"salesOrderId","productId",quantity,"unitPrice","unitCost","lineTotal","createdAt")
    SELECT gen_random_uuid(),o.id,p,1,50,20,50,o."createdAt" FROM orders o CROSS JOIN unnest($6::text[]) p
    RETURNING "productId","salesOrderId","createdAt"
  )
  INSERT INTO "StockMovement"(id,type,quantity,"productId","salesOrderId","createdAt","branchId")
    SELECT gen_random_uuid(),'SALE',1,"productId","salesOrderId","createdAt",$2 FROM items`,
      [
        branch.storeId,
        branch.id,
        prefix,
        buyers,
        lines,
        products.slice(0, lines),
      ],
    );
    if (large)
      await db.query(`INSERT INTO "BackgroundJob"(id,type,name,payload,status,"finishedAt")
    SELECT gen_random_uuid(),'arch10','history','{}','COMPLETED',now() FROM generate_series(1,1000)`);
    await db.query('COMMIT');
    if ((i + 1) % 10 === 0) console.log(phase, i + 1);
  }
  for (const table of [
    'Customer',
    'SalesOrder',
    'SalesOrderItem',
    'StockMovement',
    'BackgroundJob',
  ]) {
    await db.query('ANALYZE "' + table + '"');
    console.log(
      table,
      (await db.query('SELECT count(*) FROM "' + table + '"')).rows[0].count,
    );
  }
} finally {
  await db.end();
  await prisma.$disconnect();
}
