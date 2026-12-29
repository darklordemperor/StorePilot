import { randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { audit, Client } from './finance-audit.mjs';

// Persist evidence in the same transaction as the successful scan marker.
// New evidence or a recurrence starts a new review version.
const save = `
  WITH previous AS MATERIALIZED (SELECT id,version FROM "FinanceFinding" WHERE "storeId"=$1 AND "clearedAt" IS NULL),
  written AS (INSERT INTO "FinanceFinding" AS f
    (id,"storeId","branchId",code,subject,expected,actual,"firstSeen","lastSeen")
  SELECT id,$1,coalesce(branch,''),code,subject,expected,actual,now(),now()
  FROM jsonb_to_recordset($2::jsonb)
    AS row(id text,branch text,code text,subject text,expected text,actual text)
  ON CONFLICT ("storeId","branchId",code,subject) DO UPDATE
  SET "lastSeen"=now(), "clearedAt"=NULL,
      expected=excluded.expected, actual=excluded.actual,
      "firstSeen"=CASE WHEN CHANGED THEN now() ELSE f."firstSeen" END,
      "reviewedAt"=CASE WHEN CHANGED THEN NULL ELSE f."reviewedAt" END,
      version=CASE WHEN CHANGED THEN f.version+1 ELSE f.version END
  RETURNING id, version) SELECT w.id, p.id IS NULL AS fresh FROM written w LEFT JOIN previous p USING(id,version)
`.replaceAll('CHANGED', '(f."clearedAt" IS NOT NULL OR (f.expected,f.actual) IS DISTINCT FROM (excluded.expected,excluded.actual))');

export async function scanStore(db, store) {
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ');
  try {
    await db.query("SET LOCAL statement_timeout='60s'");
    await db.query("SET LOCAL lock_timeout='3s'");
    const lock = await db.query("SELECT pg_try_advisory_xact_lock(hashtextextended('finance:'||$1,0)) AS held",[store]);
    if (!lock.rows[0].held) {
      await db.query('ROLLBACK');
      return { skipped: true };
    }
    const report = await audit(db, {store, limit:'500'});
    const evidence = report.findings.map(row=>({...row,id:randomUUID()}));
    const written = await db.query(save,[store,JSON.stringify(evidence)]);
    const truncated = report.count > evidence.length;
    if (!truncated) {
      await db.query(`UPDATE "FinanceFinding" SET "clearedAt"=now()
        WHERE "storeId"=$1 AND "clearedAt" IS NULL AND NOT (id=ANY($2::text[]))`,
        [store,written.rows.map(row=>row.id)]);
    }
    const result = await db.query(`INSERT INTO "FinanceScan" ("storeId","lastSuccess","driftCount",truncated)
      VALUES ($1,clock_timestamp(),$2,$3) ON CONFLICT ("storeId") DO UPDATE
      SET "lastSuccess"=excluded."lastSuccess","driftCount"=excluded."driftCount",truncated=excluded.truncated
      RETURNING "lastSuccess","driftCount",truncated`,[store,report.count,truncated]);
    await db.query('COMMIT');
    return {...result.rows[0],newAlerts:written.rows.filter(row=>row.fresh).length};
  } catch (error) {
    await db.query('ROLLBACK');
    throw error;
  }
}

async function main() {
  if (!process.env.DATABASE_URL) throw Error('Missing database');
  const db = new Client({connectionString:process.env.DATABASE_URL,connectionTimeoutMillis:5000,statement_timeout:60000});
  try {
    await db.connect();
    const stores = await db.query(`SELECT s.id FROM "Store" s LEFT JOIN "FinanceScan" r ON r."storeId"=s.id
      ORDER BY r."lastSuccess" NULLS FIRST,s.id LIMIT 10`);
    for (const {id} of stores.rows) {
      try {
        const result = await scanStore(db,id);
        console.log(JSON.stringify(result));
        if (result.newAlerts) console.error('New finance findings',result.newAlerts);
      } catch {
        console.error('Store scan failed');
        process.exitCode=1;
      }
    }
  } finally { await db.end(); }
}
if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  main().catch(()=>{ console.error('Finance scan failed'); process.exitCode=1; });
}
