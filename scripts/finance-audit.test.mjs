import assert from 'node:assert/strict';
import test from 'node:test';
import { audit, Client } from './finance-audit.mjs';

const url = process.env.STOREPILOT_TEST_DATABASE_URL;
if (!url || !new URL(url).pathname.endsWith('_test')) throw Error('A migrated disposable _test database is required');
const scope = { store: 's', branch: 'a' };
function scenario(name, check) {
  test(name, async () => {
    const db = new Client({ connectionString: url });
    await db.connect();
    try {
      await db.query('BEGIN');
      for (const table of ['Branch','SalesOrder','SalesOrderItem','SalesOrderPayment',
        'SalesRefund','SalesRefundLine','InventoryStock','StockMovement']) {
        await db.query(`CREATE TEMP TABLE "${table}" ON COMMIT DROP AS TABLE public."${table}" WITH NO DATA`);
      }
      await db.query(`
        INSERT INTO "Branch" (id,"storeId") VALUES ('a','s'),('b','s'),('x','other');
        INSERT INTO "SalesOrder" (id,"storeId","branchId",status,subtotal,"discountAmount","taxAmount","taxInclusive","totalAmount","refundedAmount")
        VALUES ('o','s','a','COMPLETED',10,1,1,false,10,0), ('d','s','a','DRAFT',1,0,0,true,99,0),
               ('bad','other','x','COMPLETED',0,0,0,true,100,0);
        INSERT INTO "SalesOrderItem" (id,"salesOrderId","productId",quantity,"refundedQuantity","unitPrice","lineTotal")
        VALUES ('i','o','p',3,0,3.3333,10);
      `);
      await check(db);
    } finally {
      await db.query('ROLLBACK').finally(() => db.end());
    }
  });
}

scenario('only posted orders in scope, with inclusive and exclusive tax', async db => {
  assert.equal((await audit(db, scope)).count, 0);
  await db.query(`UPDATE "SalesOrder" SET "taxInclusive"=true, "totalAmount"=9 WHERE id='o'`);
  assert.equal((await audit(db, scope)).count, 0);
  assert.equal((await audit(db, {store:'s'})).branches, 2);
  await assert.rejects(audit(db, {store:'s',branch:'x'}));
  await assert.rejects(audit(db, {store:''}));
  await assert.rejects(audit(db, {...scope,limit:'501'}));
});

scenario('count all discrepancies even with a bounded sample', async db => {
  await db.query(`UPDATE "SalesOrderItem" SET "lineTotal"=11`);
  const result = await audit(db, {...scope,limit:'1'});
  assert.equal(result.count, 2);
  assert.deepEqual(result.findings.map(f=>f.code), ['LINE_AMOUNT']);
  assert.equal(typeof result.findings[0].expected, 'string');
});

scenario('split payments reconcile to original gross, even after a refund', async db => {
  await db.query(`INSERT INTO "SalesOrderPayment" ("salesOrderId", amount)
    VALUES ('o', 3.33),('o', 6.67),('bad', 1),('d', 88)`);
  assert.equal((await audit(db,scope)).count, 0);
  await db.query(`UPDATE "SalesOrderPayment" SET amount=3.32 WHERE amount=3.33`);
  assert.deepEqual((await audit(db,scope)).findings.map(f=>f.code), ['PAYMENT_TOTAL']);
  await db.query(`UPDATE "SalesOrderPayment" SET amount=3.34 WHERE amount=3.32`);
  assert.equal((await audit(db,scope)).count, 1);
});

scenario('partial returns reconcile, then detect header, unit and amount drift independently', async db => {
  await db.query(`
    INSERT INTO "SalesRefund" (id,"salesOrderId","branchId",amount) VALUES ('r','o','a',3.33);
    INSERT INTO "SalesRefundLine" (id,"salesRefundId","salesOrderItemId","productId",quantity,amount)
      VALUES ('l','r','i','p',1,3.33);
    UPDATE "SalesOrderItem" SET "refundedQuantity"=1;
    UPDATE "SalesOrder" SET "refundedAmount"=3.33 WHERE id='o';
  `);
  assert.equal((await audit(db,scope)).count, 0);
  await db.query(`UPDATE "SalesRefund" SET amount=10.01;
    UPDATE "SalesRefundLine" SET quantity=4, "productId"='wrong'`);
  assert.deepEqual((await audit(db,scope)).findings.map(f=>f.code),
    ['OVER_REFUND','REFUND_LINES','REFUND_LINK','REFUND_TOTAL','REFUND_UNITS']);
});
