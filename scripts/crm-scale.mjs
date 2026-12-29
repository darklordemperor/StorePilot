// Additive fixture for a freshly seeded, disposable, local PostgreSQL database only.
import { Client } from './finance-audit.mjs';
const connectionString = process.env.STOREPILOT_TEST_DATABASE_URL;
const url = new URL(connectionString);
if (
  !['localhost', '127.0.0.1'].includes(url.hostname) ||
  !url.pathname.endsWith('_test') ||
  process.argv[2] !== '--seed-test'
)
  throw Error('Use a fresh local test DB with --seed-test');
const db = new Client({ connectionString });
await db.connect();
try {
  const {
    rows: [shop],
  } = await db.query(
    `select "storeId" id from "User" where email='manager@storepilot.local'`,
  );
  if (!shop?.id) throw Error('Seed demo store first');
  if (
    (
      await db.query(
        `select 1 from "Customer" where name like 'ScaleCRM %' limit 1`,
      )
    ).rowCount
  )
    throw Error('Fixture already present');
  for (let i = 0; i < 100; i++) {
    await db.query('begin');
    const id = i
      ? (
          await db.query(
            `insert into "Store"(id,name,"updatedAt") values(gen_random_uuid(),'ScaleCRM '||$1::text,now()) returning id`,
            [i],
          )
        ).rows[0].id
      : shop.id;
    const branch = (
      await db.query(
        `insert into "Branch"(id,name,"storeId","updatedAt") values(gen_random_uuid(),'ScaleCRM',$1,now()) returning id`,
        [id],
      )
    ).rows[0].id;
    const product = (
      await db.query(
        `insert into "Product"(id,name,sku,price,cost,"storeId","updatedAt") values(gen_random_uuid(),'ScaleCRM','SCALECRM',120,40,$1,now()) returning id`,
        [id],
      )
    ).rows[0].id;
    await db.query(
      `WITH buyers AS (
 INSERT INTO "Customer"(id,name,"storeId","updatedAt")
 SELECT gen_random_uuid(),'ScaleCRM '||n,$1,now() FROM generate_series($2::int,$2::int+999) n RETURNING id,split_part(name,' ',2)::int n
 ), events AS (
 SELECT id,n,k,1+((n*37)%119)+k*(6+(n%40))+((n+k*3)%5) age,60+((n*19+k*11)%100) price FROM buyers CROSS JOIN generate_series(0,9) k
 ), orders AS (
 INSERT INTO "SalesOrder"(id,"orderNumber","customerId","storeId","branchId",subtotal,"totalAmount","completedAt","createdAt","updatedAt")
 SELECT gen_random_uuid(),'ScaleCRM-'||n||'-'||k,id,$1,$3,price,price,now()-age*interval '1 day',now()-age*interval '1 day',now() FROM events RETURNING id,subtotal
 )
 INSERT INTO "SalesOrderItem"(id,"salesOrderId","productId",quantity,"unitPrice","unitCost","lineTotal")
 SELECT gen_random_uuid(),id,$4,1,subtotal,40,subtotal FROM orders`,
      [id, i * 1000, branch, product],
    );
    await db.query('commit');
    if ((i + 1) % 10 === 0) console.log(i + 1, 'stores');
  }
  for (const table of ['Customer', 'SalesOrder', 'SalesOrderItem'])
    await db.query('ANALYZE "' + table + '"');
  console.log(
    (
      await db.query(
        `select count(distinct "customerId") customers,count(*) orders from "SalesOrder" where "orderNumber" like 'ScaleCRM-%'`,
      )
    ).rows[0],
  );
} finally {
  await db.end();
}
