const {fork}=require('node:child_process');
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {setTimeout:delay}=require('node:timers/promises');
const load=require('node:module').createRequire(require('node:path').resolve(__dirname,'../nestbackend/package.json'));
const url=new URL(process.env.DATABASE_URL);
assert.equal(url.hostname,'127.0.0.1');assert.equal(url.pathname,'/pilot_arch_suite_test');
assert.equal(process.env.DATABASE_URL,process.env.STOREPILOT_TEST_DATABASE_URL);
Object.assign(process.env,{DB_POOL_ROLE:'worker',DB_WORKER_REPLICAS:'3',WORKER_DB_POOL_MAX:'6',JOB_QUEUE_CONCURRENCY:'4',JOB_QUEUE_POLL_MS:'150',JOB_PROCESSING_ENABLED:'true',OBS_BUSINESS_ENABLED:'false'});
const {PrismaService}=load('./dist/src/prisma/prisma.service.js');
const {JobQueueService}=load('./dist/src/common/scale/job-queue.service.js');
const db=new PrismaService(),queue=new JobQueueService(db);
async function worker(){
 const handler=(tx,payload)=>tx.$executeRaw`INSERT INTO arch_worker_checks VALUES (${payload.id},${process.pid},clock_timestamp())`;
 queue.registerTransactional('export.test',handler);
 queue.registerTransactional('finance.test',handler);
 queue.register('test.failure',async(_,attempt)=>{if(attempt===1||!process.env.REPLAY)throw Error('fixture')});
 process.on('message',async msg=>{
 if(msg==='stop'){await queue.onModuleDestroy();await db.$disconnect();process.exit(0)}
 });
 queue.onApplicationBootstrap();
}
async function run(){
 const tag=randomUUID();
 const children=[];
 await db.$executeRaw`CREATE TABLE IF NOT EXISTS arch_worker_checks (id text,worker int,done timestamptz)`;
 const count=async()=>Number((await db.$queryRaw`SELECT count(*)::int n FROM arch_worker_checks WHERE id LIKE ${tag+'%'}`)[0].n);
 const started=Date.now();
 try{
 await db.$executeRaw`INSERT INTO "BackgroundJob"(id,name,type,priority,payload,"runAt")
 SELECT ${tag}||i,${tag},'export.test',0,jsonb_build_object('id',${tag}||i),now() FROM generate_series(1,10000)i`;
 assert.equal(await queue.enqueue('test.failure',{},{name:tag,maxAttempts:2,backoffMs:50,dedupeKey:tag}),true);
 assert.equal(await queue.enqueue('test.failure',{},{name:tag,dedupeKey:tag}),false);
 await assert.rejects(queue.enqueue('export.test',{id:tag+'extra'}),/queue full/);
 for(let i=0;i<3;i++)children.push(fork(__filename,['worker'],{windowsHide:true}));
 async function until(fn){while(!await fn()){if(Date.now()-started>600000)throw Error('timeout');await delay(200)}}
 await until(async()=>await count()>=100);
 const before=await count();
 await queue.enqueue('finance.test',{id:tag+'critical'},{name:tag});
 await until(async()=>await db.backgroundJob.count({where:{name:tag,priority:2,status:'COMPLETED'}}));
 const at=await count();assert(at<10000);
 await until(async()=>await db.backgroundJob.count({where:{name:tag,status:'COMPLETED'}})===10001);
 const dead=await db.backgroundJob.findFirstOrThrow({where:{name:tag,status:'DEAD'}});
 assert.equal(dead.attempts,2);
 const id=tag+'1';
 // Simulate loss of the acknowledgement after the effect committed.
 await db.$executeRaw`UPDATE "BackgroundJob" SET status='RUNNING',lease=gen_random_uuid()::text,"lockedAt"=now()-interval '2 minutes' WHERE id=${id}`;
 await until(async()=>await db.backgroundJob.count({where:{id,status:'COMPLETED',attempts:2}}));
 const [summary]=await db.$queryRaw`SELECT count(*)::int effects,count(distinct id)::int ids,count(distinct worker)::int workers FROM arch_worker_checks WHERE id LIKE ${tag+'%'}`;
 assert.deepEqual(summary,{effects:10001,ids:10001,workers:3});
 console.log(JSON.stringify({summary,before,at,dead:dead.attempts,ms:Date.now()-started,metrics:await queue.attemptStats()}));
 await db.backgroundJob.deleteMany({where:{name:tag}});
 await db.$executeRaw`DELETE FROM arch_worker_checks WHERE id LIKE ${tag+'%'}`;
 }finally{for(const c of children)if(c.connected)c.send('stop');await db.$disconnect()}
}
(process.argv[2]?worker():run()).catch(e=>{console.error(e);process.exitCode=1});
