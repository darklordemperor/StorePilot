import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {Client} from './finance-audit.mjs';
const connectionString=process.env.STOREPILOT_TEST_DATABASE_URL;
const url=new URL(connectionString);
assert.equal(url.hostname,'127.0.0.1');
assert.equal(connectionString,process.env.DATABASE_URL);
const large=process.argv[2]==='large';
assert.equal(url.pathname,large?'/pilot_arch10_test':'/pilot_arch_suite_test');
const db=new Client({connectionString});
await db.connect();
const query=async(sql,...params)=>(await db.query(sql,params)).rows;
const insert=(id)=>query(`INSERT INTO "SalesOrder"(id,"orderNumber","storeId","branchId","updatedAt","completedAt") SELECT $1,$1,"storeId",id,now(),now() FROM "Branch" LIMIT 1`,id);
const drain=async()=>{for(let n=0;n<1500;n++){if(!(await query('SELECT dispatch_domain_events(2000) n'))[0].n)return}throw Error('queue did not drain')};
try{
 const tag=randomUUID();
 if(process.argv[2]==='crash'){
 await query('BEGIN');await insert(process.argv[3]);await query('COMMIT');process.exit(73);
 }
 if(large){
 const t=Date.now();
 await query(`INSERT INTO "DomainEvent"(aggregate,kind,payload)
 SELECT $1::text||i,'ARCH_CAPACITY',jsonb_build_object('source',i) FROM generate_series(1,100000)i`,tag);
 const inserted=Date.now()-t;
 await drain();
 const [counts]=await query(`SELECT count(*)::int n,count(delivered)::int delivered,count(i.event)::int consumed FROM "DomainEvent" e LEFT JOIN "EventInbox" i ON e.id=i.event WHERE aggregate LIKE $1`,tag+'%');
 console.log({counts,inserted,elapsed:Date.now()-t});
 assert.deepEqual(counts,{n:100000,delivered:100000,consumed:100000});
 }else{
 const stream='sale:'+tag;
 const events=()=>query('SELECT * FROM "DomainEvent" WHERE aggregate=$1 ORDER BY id',stream);
 await query('BEGIN');await insert(tag);await query('ROLLBACK');assert.equal((await events()).length,0);
 const child=spawnSync(process.execPath,[fileURLToPath(import.meta.url),'crash',tag],{windowsHide:true,timeout:20000});
 assert.equal(child.status,73);
 const [sale]=await events();assert.equal(sale.kind,'SALE_COMPLETED');assert.equal(sale.delivered,null);
 await query(`UPDATE "SalesOrder" SET status='CANCELLED' WHERE id=$1`,tag);
 await query('UPDATE "DomainEvent" SET version=2 WHERE id=$1',sale.id);
 for(let i=0;i<5;i++){
 await query('UPDATE "DomainEvent" SET due=now() WHERE id=$1',sale.id);
 await drain();
 }
 let [head,tail]=await events();assert(head.dead);assert.equal(tail.attempts,0);
 await query('UPDATE "DomainEvent" SET version=1,dead=false,attempts=0,due=now() WHERE id=$1 AND dead',sale.id);
 await drain();
 [head,tail]=await events();assert(head.delivered&&tail.delivered&&head.delivered<=tail.delivered);
 const totals=()=>query('SELECT * FROM "EventTotal" ORDER BY kind');
 const before=await totals();
 await query('UPDATE "DomainEvent" SET delivered=NULL,due=now() WHERE id=$1',sale.id);
 await drain();
 assert.deepEqual(await totals(),before);
 const kinds=await query('SELECT kind,count(*)::int n FROM "DomainEvent" GROUP BY kind ORDER BY kind');
 console.log({rollback:true,crash:child.status,replayed:true,kinds});
 await query('DELETE FROM "SalesOrder" WHERE id=$1',tag);
 }
}finally{await db.end()}
