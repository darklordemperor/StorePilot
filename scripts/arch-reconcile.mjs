import assert from 'node:assert/strict';
import { Client, audit } from './finance-audit.mjs';

const connectionString = process.env.STOREPILOT_TEST_DATABASE_URL;
const url = new URL(connectionString);
assert(
  connectionString === process.env.DATABASE_URL &&
    url.hostname === '127.0.0.1' &&
    !url.search &&
    url.pathname === '/pilot_arch10_test',
);
const db = new Client({ connectionString });
await db.connect();
try {
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  const { rows } = await db.query(
    `SELECT id,"storeId" FROM "Branch" WHERE name LIKE 'ARCH10-%' ORDER BY name`,
  );
  assert.equal(rows.length, 100);
  assert.equal(new Set(rows.map((r) => r.storeId)).size, 100);
  let orders = 0,
    findings = 0;
  for (const row of rows) {
    const report = await audit(db, { store: row.storeId, branch: row.id });
    assert.equal(report.branches, 1);
    orders += report.orders;
    findings += report.count;
  }
  const {
    rows: [extra],
  } = await db.query(`
    SELECT (SELECT count(*)::int FROM "InventoryStock" WHERE quantity<0) AS negative,
      (SELECT count(*)-count(DISTINCT "idempotencyKey") FROM "SalesOrder" WHERE "orderNumber" LIKE 'A10-%')::int AS duplicate_keys,
      (SELECT count(*)::int FROM "SalesOrder" o WHERE "orderNumber" LIKE 'A10-%' AND
        ((SELECT count(*) FROM "StockMovement" m WHERE m."salesOrderId"=o.id AND type='SALE')<>1 OR
         (SELECT count(*) FROM "StockMovement" m WHERE m."salesOrderId"=o.id AND type='RETURN')<>CASE WHEN o.status='REFUNDED' THEN 1 ELSE 0 END)) AS ledger_mismatches`);
  console.log(
    JSON.stringify({ branches: rows.length, orders, findings, ...extra }),
  );
  assert(orders >= 2000000);
  assert.equal(findings, 0);
  assert(Object.values(extra).every((x) => x === 0));
  const { rows: [delivery] } = await db.query(`
    SELECT count(*)::int events, count(e.delivered)::int delivered, count(i.event)::int consumed,
      (SELECT count(*)::int FROM "EventTotal" t FULL JOIN
       (SELECT kind,count(*) total FROM "DomainEvent" GROUP BY kind) d USING(kind)
       WHERE t.total IS DISTINCT FROM d.total) mismatches
    FROM "DomainEvent" e LEFT JOIN "EventInbox" i ON i.event=e.id AND i.consumer='activity-v1'`);
  console.log(JSON.stringify(delivery));
  assert(delivery.events >= 100000);
  assert.equal(delivery.events, delivery.delivered);
  assert.equal(delivery.events, delivery.consumed);
  assert.equal(delivery.mismatches, 0);
  await db.query('COMMIT');
} finally {
  await db.end();
}
