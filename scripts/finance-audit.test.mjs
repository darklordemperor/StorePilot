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
        'SalesRefund','SalesRefundLine','InventoryStock','StockMovement','GiftCard','GiftCardTransaction','CashShift','CashShiftMovement']) {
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

scenario('absolute adjustments reset history and branches stay isolated', async db => {
  await db.query(`
    INSERT INTO "StockMovement" ("branchId","productId",type,quantity,"createdAt") VALUES
      ('a','p','IN',100,'2025-01-01'),('a','p','ADJUSTMENT',8,'2025-01-02'),
      ('a','p','SALE',3,'2025-01-03'),('a','p','RETURN',1,'2025-01-03'),
      ('a','p','OUT',2,'2025-01-04'),('a','p','IN',1,'2025-01-05'),
      ('b','p','IN',20,'2025-01-01'),('x','p','IN',7,'2025-01-01');
    INSERT INTO "InventoryStock" ("branchId","productId",quantity) VALUES ('a','p',5);
  `);
  assert.equal((await audit(db,scope)).count, 0);
  assert.deepEqual((await audit(db,{store:'s'})).findings.map(f=>f.code), ['STOCK_MISSING']);
  await db.query(`UPDATE "InventoryStock" SET quantity=4`);
  const [issue] = (await audit(db,scope)).findings;
  assert.deepEqual([issue.code,issue.expected,issue.actual],['STOCK_BALANCE','5','4']);
  await db.query(`UPDATE "StockMovement" SET "createdAt"='2025-01-02' WHERE type='SALE'`);
  assert.equal((await audit(db,scope)).findings[0].code, 'STOCK_AMBIGUOUS');
});

scenario('negative ledger and positive unexplained balance are flagged, empty zero is valid', async db => {
  await db.query(`
    INSERT INTO "StockMovement" ("branchId","productId",type,quantity,"createdAt")
      VALUES ('a','p','OUT',2,'2025-01-01');
    INSERT INTO "InventoryStock" ("branchId","productId",quantity)
      VALUES ('a','p',-2),('a','q',2),('a','z',0);
  `);
  assert.deepEqual((await audit(db,scope)).findings.map(f=>f.subject), ['p','q']);
});

scenario('signed card ledger includes top-ups and expiry leaves unspent credit intact', async db => {
  await db.query(`
    INSERT INTO "GiftCard" (id,"storeId",balance,"initialBalance","expiresAt")
      VALUES ('gc','s',8,10,'2025-01-02'),('other','other',3,3,NULL);
    INSERT INTO "GiftCardTransaction" ("giftCardId",type,amount,"createdAt") VALUES
      ('gc','ISSUE',10,'2025-01-01'),('gc','REDEEM',-6,'2025-01-01'),
      ('gc','REFUND_CREDIT',2,'2025-01-03'),('gc','ISSUE',3,'2025-01-01'),('gc','ADJUSTMENT',-1,'2025-01-01');
  `);
  assert.equal((await audit(db,{store:'s'})).count,0);
  await db.query(`UPDATE "GiftCardTransaction" SET "createdAt"='2025-02-01' WHERE type='REDEEM';
    UPDATE "GiftCard" SET balance=9`);
  assert.deepEqual((await audit(db,{store:'s'})).findings.map(x=>x.code),['CARD_BALANCE','CARD_EXPIRED_USE']);
  assert.equal((await audit(db,scope)).count,0);
});

scenario('drawer movements, capped cash refunds, credit and close boundaries',async db=>{
  await db.query(`
    UPDATE "SalesOrder" SET "completedAt"='2026-01-01T08:00Z', "refundedAmount"=8 WHERE id='o';
    INSERT INTO "SalesOrderPayment" ("salesOrderId",method,amount) VALUES ('o','CASH',6),('o','CARD',4);
    INSERT INTO "SalesRefund" (id,"salesOrderId","branchId",amount,"toGiftCard","createdAt") VALUES
      ('r1','o','a',2,false,'2026-01-01T09:00Z'),('r2','o','a',1,true,'2026-01-01T10:00Z'),
      ('r3','o','a',5,false,'2026-01-01T10:00:00.001Z');
    INSERT INTO "CashShift" (id,"branchId",status,"openingFloat","openedAt","closedAt","expectedCash","countedCash",variance) VALUES
      ('s1','a','CLOSED',50,'2026-01-01T08:00Z','2026-01-01T10:00Z',51,52,1),
      ('s2','a','CLOSED',50,'2026-01-01T10:00:00.001Z','2026-01-01T11:00Z',46,46,0);
    INSERT INTO "CashShiftMovement" ("cashShiftId",type,amount) VALUES ('s1','CASH_IN',5),('s1','CASH_OUT',2),('s1','SAFE_DROP',6);
  `);
  const cash=async()=> (await audit(db,scope)).findings.filter(f=>f.code.startsWith('SHIFT_'));
  assert.deepEqual(await cash(),[]);
  await db.query(`UPDATE "CashShift" SET "expectedCash"=49, variance=0 WHERE id='s1'`);
  assert.deepEqual((await cash()).map(f=>f.code),['SHIFT_EXPECTED','SHIFT_VARIANCE']);
});

scenario('cancel returns remaining cash after prior refund, open shifts ignored',async db=>{
  await db.query(`
    UPDATE "SalesOrder" SET "completedAt"='2026-01-01T07:00Z', "cancelledAt"='2026-01-01T09:00Z',
      "refundedAmount"=2,status='CANCELLED' WHERE id='o';
    INSERT INTO "SalesOrderPayment" ("salesOrderId",method,amount) VALUES ('o','CASH',7),('o','GIFT_CARD',3);
    INSERT INTO "SalesRefund" (id,"salesOrderId","branchId",amount,"toGiftCard","createdAt")
      VALUES ('r','o','a',2,false,'2026-01-01T07:10Z');
    INSERT INTO "CashShift" (id,"branchId",status,"openingFloat","openedAt","closedAt","expectedCash","countedCash",variance)
      VALUES ('s1','a','CLOSED',50,'2026-01-01T08:00Z','2026-01-01T10:00Z',45,45,0),
      ('s2','a','OPEN',50,'2026-01-01T12:00Z',NULL,NULL,NULL,NULL);
  `);
  assert.equal((await audit(db,scope)).count,0);
});
