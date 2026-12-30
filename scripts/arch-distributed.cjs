const assert = require('node:assert/strict');
const {createRequire}=require('node:module');
const load=createRequire(require('node:path').resolve(__dirname,'../nestbackend/package.json'));
const {Client}=load('pg');
const url=new URL(process.env.STOREPILOT_TEST_DATABASE_URL);
assert.equal(url.hostname,'127.0.0.1');
assert.equal(url.pathname,'/pilot_arch_suite_test');
assert.equal(process.env.STOREPILOT_TEST_DATABASE_URL,process.env.DATABASE_URL);
const db=new Client({connectionString:process.env.DATABASE_URL});
async function cache(){
 const {SharedCache,cacheLifetime}=load('./dist/src/common/scale/shared-cache.js');
 const {RedisMiniClient}=load('./dist/src/common/scale/redis-client.js');
 const clients=Array.from({length:3},()=>new RedisMiniClient('redis://127.0.0.1:16505'));
 const servers=clients.map(c=>new SharedCache(c));
 await db.query('BEGIN');
 await db.query(`INSERT INTO "Store"(id,name,"updatedAt") VALUES('arch-second','Second',now())`);
 await db.query(`INSERT INTO "Product"(id,name,sku,"storeId","updatedAt") VALUES('arch-item','item','arch-item','arch-second',now())`);
 const {rows}=await db.query('SELECT DISTINCT "storeId" FROM "Product" LIMIT 2');
 assert.equal(rows.length,2);
 const ids=[rows[0].storeId,rows[1].storeId];
 let sql=0;
 async function read(id){sql++;return (await db.query('SELECT id,"storeId" FROM "Product" WHERE "storeId"=$1 ORDER BY id LIMIT 10',[id])).rows}
 const run=async enabled=>{
 sql=0;
 const values=[];
 for(let i=0;i<300;i++){
 const id=ids[i%2];
 values.push(enabled?await servers[i%3].read(id,60,()=>read(id)):await read(id));
 }
 return {sql,values};
 };
 await servers[0].invalidate();
 const baseline=await run(false),after=await run(true);
 assert.deepEqual(after.values,baseline.values);
 const hits=servers.reduce((n,s)=>n+s.counts.shared_hits,0);
 assert(hits>=255&&after.sql<=180);
 const t=Date.now();await servers[1].invalidate();
 sql=0;await Promise.all(servers.map(s=>s.read(ids[0],60,()=>read(ids[0]))));
 const lag=Date.now()-t;assert(lag<2000);assert.equal(sql,1);
 let done,started;
 const ready=new Promise(r=>{started=r});
 const late=servers[0].read('slow',5,()=>new Promise(resolve=>{done=resolve;started()}));
 await ready;await servers[1].invalidate();done(1);await late;
 assert.equal(await servers[2].read('slow',5,async()=>2),2);
 const ttl=Array.from({length:100},()=>cacheLifetime(60,false));
 assert(Math.min(...ttl)>=54000&&Math.max(...ttl)<60000&&new Set(ttl).size>1);
 let loads=0;
 const empty=()=>Promise.resolve(++loads&&[]);
 await servers[0].read('negative',60,empty);await servers[1].read('negative',60,empty);assert.equal(loads,1);
 await new Promise(r=>setTimeout(r,2050));await Promise.all(servers.map(s=>s.read('negative',60,empty)));assert.equal(loads,2);
 const command=clients[0].command.bind(clients[0]);
 const offline=new RedisMiniClient('redis://127.0.0.1:1');
 clients[0].command=offline.command.bind(offline);
 await servers[0].invalidate();assert.equal(await servers[0].read('slow',5,async()=>3),3);
 clients[0].command=command;await new Promise(r=>setTimeout(r,550));
 assert.equal(await servers[0].read('slow',5,async()=>4),4);
 assert.equal(await servers[1].read('slow',5,async()=>5),4);
 await db.query("ROLLBACK");
 console.log({baseline:baseline.sql,after:after.sql,hits,lag,stores:rows.length,loads});
}
async function main(){await db.connect();try{await cache()}finally{await db.end()}}
main().catch(e=>{console.error(e);process.exitCode=1});
