import {randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';
import test from 'node:test';
import {Client} from './finance-audit.mjs';
import {scanStore} from './finance-scan.mjs';

const connectionString = process.env.STOREPILOT_TEST_DATABASE_URL;
if (!connectionString || !new URL(connectionString).pathname.endsWith('_test')) throw Error('Disposable database required');

async function fixture(check) {
  const db = new Client({connectionString});
  const store = randomUUID();
  await db.connect();
  try {
    await db.query(`INSERT INTO "Store" (id,name,"updatedAt") VALUES ($1,'Finance test',now())`,[store]);
    await db.query(`INSERT INTO "Branch" (id,name,"storeId","updatedAt") VALUES ($1,'Branch',$2,now())`,[randomUUID(),store]);
    await db.query(`INSERT INTO "GiftCard" (id,code,"storeId",balance,"initialBalance","updatedAt") VALUES ($1,'test',$2,1,1,now())`,[randomUUID(),store]);
    await check(db,store);
  } finally {
    try {
      for (const table of ['GiftCard','Branch']) await db.query(`DELETE FROM "${table}" WHERE "storeId"=$1`,[store]);
      await db.query('DELETE FROM "Store" WHERE id=$1',[store]);
    } finally {await db.end();}
  }
}

test('one alert per discrepancy until it clears or the evidence changes',()=>fixture(async(db,id)=>{
  const first=await scanStore(db,id);
  assert.equal(first.newAlerts,1);
  assert.equal(first.driftCount,1);
  assert.ok(first.lastSuccess instanceof Date);
  assert.equal((await scanStore(db,id)).newAlerts,0);
  const set=value=>db.query('UPDATE "GiftCard" SET balance=$1 WHERE "storeId"=$2',[value,id]);
  await set(2);
  assert.equal((await scanStore(db,id)).newAlerts,1);
  await set(0);
  assert.equal((await scanStore(db,id)).driftCount,0);
  await set(2);
  assert.equal((await scanStore(db,id)).newAlerts,1);
  const {rows}=await db.query('SELECT version FROM "FinanceFinding" WHERE "storeId"=$1',[id]);
  assert.deepEqual(rows,[{version:3}]);
}));

test('bounded sample preserves the count and never auto-clears an unseen item',()=>fixture(async(db,id)=>{
  await scanStore(db,id);
  await db.query(`INSERT INTO "GiftCard" (id,code,"storeId",balance,"initialBalance","updatedAt")
    SELECT $1 || '-' || n,n::text,$1,1,1,now() FROM generate_series(1,500) n`,[id]);
  const result=await scanStore(db,id);
  assert.equal(result.driftCount,501);
  assert.equal(result.truncated,true);
  assert.ok(result.newAlerts<=500);
  assert.equal((await db.query('SELECT id FROM "FinanceFinding" WHERE "storeId"=$1 AND "clearedAt" IS NOT NULL',[id])).rowCount,0);
}));

test('interrupted publication rolls back evidence and preserves the last successful scan',()=>fixture(async(db,id)=>{
  const original=await scanStore(db,id);
  await db.query('UPDATE "GiftCard" SET balance=2 WHERE "storeId"=$1',[id]);
  // Abort after upserting the new evidence, before the scan marker can advance.
  const interrupted={query:(sql,args)=>sql.includes('INSERT INTO "FinanceScan"')
    ? db.query('SELECT 1/0') : db.query(sql,args)};
  await assert.rejects(scanStore(interrupted,id),{code:'22012'});
  const {rows:[previous]}=await db.query(`SELECT f.actual, f.version, s."lastSuccess"
    FROM "FinanceFinding" f JOIN "FinanceScan" s USING ("storeId") WHERE f."storeId"=$1`,[id]);
  assert.equal(previous.actual,'1.00');
  assert.equal(previous.version,1);
  assert.deepEqual(previous.lastSuccess,original.lastSuccess);
  assert.equal((await scanStore(db,id)).newAlerts,1);
}));

test('lost commit acknowledgement and overlapping workers do not duplicate alerts',()=>fixture(async(db,id)=>{
  const peer=new Client({connectionString});
  await peer.connect();
  try {
    let overlap;
    const lost={query:async(sql,args)=>{
      const result=await db.query(sql,args);
      if(sql.includes('INSERT INTO "FinanceScan"')) overlap=await scanStore(peer,id);
      if(sql==='COMMIT')throw Error('lost acknowledgement');
      return result;
    }};
    await assert.rejects(scanStore(lost,id),/lost acknowledgement/);
    assert.deepEqual(overlap,{skipped:true});
    const retry=await scanStore(peer,id);
    assert.equal(retry.newAlerts,0);
    assert.equal(retry.driftCount,1);
    assert.equal((await peer.query('SELECT id FROM "FinanceFinding" WHERE "storeId"=$1',[id])).rowCount,1);
  }finally{await peer.end();}
}));
