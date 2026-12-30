// Run after the backend build on a seeded, disposable local database only.
const assert = require('node:assert/strict');
const {randomUUID} = require('node:crypto');
const {fork} = require('node:child_process');
const {once} = require('node:events');
const os = require('node:os');
const use = require('node:module').createRequire(require.resolve('../nestbackend/package.json'));
const connectionString = process.env.STOREPILOT_TEST_DATABASE_URL;
const url = new URL(connectionString);
assert(connectionString === process.env.DATABASE_URL && url.hostname==='127.0.0.1' && !url.search && url.pathname==='/pilot_arch_suite_test');

async function child(){
 const {NestFactory}=use('@nestjs/core');
 const {AppModule}=use('./dist/src/app.module');
 const {RequestBudget}=use('./dist/src/common/scale/resilience');
 const {drain}=use('./dist/src/common/scale/drain');
 const {ApiExceptionFilter}=use('./dist/src/common/filters/api-exception.filter');
 const {apiValidation}=use('./dist/src/common/api-validation');
 const {PrismaService}=use('./dist/src/prisma/prisma.service');
 const app=await NestFactory.create(AppModule,{logger:false,abortOnError:false});
 const db=app.get(PrismaService);
 app.setGlobalPrefix('api');
 app.useGlobalPipes(apiValidation);
 app.useGlobalFilters(new ApiExceptionFilter());
 app.useGlobalGuards(new RequestBudget(db.poolLimit));
 await app.listen(0,'127.0.0.1');
 process.once('disconnect',()=>process.exit());
 process.on('message',async action=>{
 if(action==='stop'){await drain(app);process.exit(0)}
 const waits=(await db.pool.waits.get()).values;
 process.send({cpu:process.cpuUsage(),rss:process.memoryUsage().rss,waits:{
 under50:waits.find(v=>Number(v.labels.le)===0.05&&v.labels.result==='ok')?.value??0,
 count:waits.find(v=>v.metricName.endsWith('_count')&&v.labels.result==='ok')?.value??0,
 errors:waits.find(v=>v.metricName.endsWith('_count')&&v.labels.result==='error')?.value??0}});
 });
 process.send(await app.getUrl()+'/api/');
}
async function parent(){
 const pg=new (use('pg').Client)({connectionString});
 await pg.connect();
 const all=new Set(),nodes=[],results=[];
 const env={...process.env,JWT_SECRET:randomUUID(),REDIS_URL:'',THROTTLE_DISABLED:'true',JOB_PROCESSING_ENABLED:'false',OUTBOX_ENABLED:'false',DB_API_REPLICAS:'3',DB_POOL_MAX:'12',DB_WORKER_REPLICAS:'3',WORKER_DB_POOL_MAX:'6',DB_REPORT_REPLICAS:'1',REPORT_DB_POOL_MAX:'6'};
 async function spawn(role){
 const p=fork(__filename,['child'],{env:{...env,DB_POOL_ROLE:role},windowsHide:true});
 all.add(p);
 p.once('exit',()=>all.delete(p));
 const [root]=await Promise.race([once(p,'message'),once(p,'exit').then(()=>{throw Error('startup failed')})]);
 return {root,p};
 }
 async function sample({p}){const reply=once(p,'message');p.send('sample');return (await reply)[0]}
 async function stop({p}){const exit=once(p,'exit');p.send('stop');assert.equal((await exit)[0],0)}
 const headers={'Content-Type':'application/json'};
 async function request(node,path,body){
 const r=await fetch(node.root+path,{headers,method:body?'POST':'GET',body:body&&JSON.stringify(body),signal:AbortSignal.timeout(8000)});
 assert(r.ok,path.split('?')[0]+' '+r.status);
 return r.json();
 }
 function stats(times){
 times.sort((a,b)=>a-b);
 const pct=p=>+times[Math.ceil(p*times.length)-1].toFixed(2);
 return {count:times.length,p95:pct(.95),p99:pct(.99)};
 }
 try{
 const first=await spawn('api');
 headers.Authorization='Bearer '+(await request(first,'auth/login',{email:'manager@storepilot.local',password:'password123'})).accessToken;
 for(let replicas=1;replicas<=3;replicas++){
 nodes.push(replicas===1?first:await spawn('api'));
 const times=[];
 let n=0;
 const get=()=>request(nodes[n++%replicas],'products?limit=20');
 for(let i=0;i<60;i++)await get();
 const before=await Promise.all(nodes.map(sample));
 const start=performance.now();
 await Promise.all(Array.from({length:12},async()=>{
 while(performance.now()-start<10000){
 const t=performance.now(); await get(); times.push(performance.now()-t);
 }
 }));
 const elapsed=performance.now()-start,after=await Promise.all(nodes.map(sample));
 const result={replicas,...stats(times),rps:+(1000*times.length/elapsed).toFixed(2),
 cpuPct:after.map(({cpu},i)=>Math.round((cpu.user+cpu.system-before[i].cpu.user-before[i].cpu.system)/elapsed/10)),rssMiB:after.map(x=>Math.round(x.rss/2**20)),freeGiB:+(os.freemem()/2**30).toFixed(2)};
 results.push(result);console.log(JSON.stringify(result));
 }
 const report=await spawn('reporting');
 const {rows:[scope]}=await pg.query(`SELECT s."branchId",s."productId",s.quantity,b."storeId"
 FROM "InventoryStock" s JOIN "Branch" b ON b.id=s."branchId" JOIN "User" u ON u."storeId"=b."storeId" JOIN "Product" p ON p.id=s."productId"
 WHERE u.email='manager@storepilot.local' AND p."isActive" AND NOT p."isBundle" AND p."archivedAt" IS NULL AND p.price>0 ORDER BY s.quantity DESC LIMIT 1`);
 assert(scope);
 const {branchId,productId,storeId}=scope;
 await request(first,'stock-movements',{branchId,productId,type:'IN',quantity:30});
 const day=new Date().toISOString().slice(0,10);
 const path='statistics/branch-performance?storeId='+storeId+'&startDate='+day+'&endDate='+day;
 const prefix='A09-'+randomUUID()+'-',times=[];
 let reports=0,running=true;
 const analytics=(async()=>{while(running){await request(report,path);reports++;await new Promise(r=>setTimeout(r,20))}})();
 let removed;
 for(let i=0;i<30;i++){
 const body={branchId,storeId,orderNumber:prefix+i,idempotencyKey:randomUUID(),items:[{productId,quantity:1}]};
 const node=nodes[i%nodes.length];
 const start=performance.now();
 const sale=await request(node,'sales-orders',body);
 times.push(performance.now()-start);
 if(i===14){
 const pending=request(node,'products?limit=20');
 await new Promise(r=>setTimeout(r,3));
 removed=stop(nodes.pop());
 assert.equal((await request(first,'sales-orders',body)).id,sale.id);
 await pending;
 }
 }
 running=false;await analytics;await removed;
 const {rows:[check]}=await pg.query(`SELECT (SELECT count(*)::int FROM "SalesOrder" WHERE "orderNumber" LIKE $1) sales,quantity FROM "InventoryStock" WHERE "branchId"=$2 AND "productId"=$3`,[prefix+'%',branchId,productId]);
 assert.deepEqual(check,{sales:30,quantity:scope.quantity});
 const pools=await Promise.all([...nodes,report].map(sample));
 const result={checkout:stats(times),reports,sales:check.sales,gain:+(results[2].rps/results[0].rps).toFixed(3),pools:pools.map(x=>x.waits)};
 console.log(JSON.stringify(result));
 assert(reports>0&&result.checkout.p95<300);
 assert(result.pools.every(p=>!p.errors&&p.under50/p.count>=0.95));
 }finally{
 await pg.end();
 await Promise.all([...all].map(p=>stop({p})));
 }
}
(process.argv[2]==='child'?child():parent()).catch(e=>{console.error(e);process.exit(1)});
