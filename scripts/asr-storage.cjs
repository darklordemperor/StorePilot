const assert = require("node:assert/strict");
const {
  db,
  start,
  login,
  refresh,
  run,
  load,
  wait,
} = require("./asr-fixture.cjs");
const { PrismaService } = load("./dist/src/prisma/prisma.service.js");
const { pruneBatch, SESSION_BATCH_PAUSE_MS } = load(
  "./dist/src/common/scale/session-maintenance.js",
);
async function sizes(label) {
  const result = await db.query(
    `SELECT relname,pg_table_size(relid)::int AS heap_bytes,pg_indexes_size(relid)::int AS index_bytes,n_live_tup,n_dead_tup FROM pg_stat_user_tables WHERE relname IN ('RefreshToken','SignInAttempt') ORDER BY relname`,
  );
  console.log(label, JSON.stringify(result.rows));
}
async function profile(count) {
  const times = [[], []];
  for (let i = 0; i < count; i++) {
    const t = performance.now();
    const a = await login();
    const m = performance.now();
    const b = await refresh(0, a);
    assert(b.refreshToken !== a.refreshToken);
    times[0].push(m - t);
    times[1].push(performance.now() - m);
  }
  return times.map((a) => a.sort((a, b) => a - b)[Math.ceil(count * 0.95) - 1]);
}
run(async (hash) => {
  await start(0);
  const {
    rows: [{ id }],
  } = await db.query(
    `INSERT INTO "User"(id,email,"passwordHash","updatedAt") VALUES(gen_random_uuid(),'history@example.com',$1,now()) RETURNING id`,
    [hash],
  );
  await sizes("empty");
  await db.query(
    `INSERT INTO "RefreshToken"(id,"userId","familyId","tokenHash","updatedAt","expiresAt","revokedAt")
 SELECT gen_random_uuid(),$1,gen_random_uuid(),repeat(md5(i::text),2),now(),
 CASE WHEN i=0 THEN now()+interval '1 day' ELSE now()-interval '1 day' END,
 CASE WHEN i=-1 THEN now() ELSE NULL END FROM generate_series(-1,1000000) i`,
    [id],
  );
  await db.query(
    `INSERT INTO "SignInAttempt" SELECT md5(i::text),1,now()-interval '2 days' FROM generate_series(1,10000) i`,
  );
  await db.query('VACUUM ANALYZE "RefreshToken","SignInAttempt"');
  await sizes("before");
  const writer = new PrismaService();
  await writer.onModuleInit();
  try {
    await profile(20);
    const before = await profile(160);
    let batches = 0,
      tokens = 0,
      attempts = 0;
    let measuring = true,
      overlap = 0;
    async function clean() {
      while (true) {
        const r = await pruneBatch(writer);
        assert(r.tokens <= 500 && r.attempts <= 500);
        tokens += r.tokens;
        attempts += r.attempts;
        batches++;
        if (!r.tokens && !r.attempts) return;
        if (measuring) {
          overlap++;
          await wait(SESSION_BATCH_PAUSE_MS);
        }
      }
    }
    const [after] = await Promise.all([
      profile(160).finally(() => {
        measuring = false;
      }),
      clean(),
    ]);
    console.log(
      "storage P95 ms login/refresh",
      JSON.stringify({ before, after, overlap, batches, tokens, attempts }),
    );
    assert(overlap > 0);
    assert.equal(tokens, 1000000);
    assert.equal(attempts, 10000);
    const {
      rows: [r],
    } = await db.query(
      `SELECT count(*)::int n,count("revokedAt")::int revoked FROM "RefreshToken" WHERE "userId"=$1`,
      [id],
    );
    assert.deepEqual(r, { n: 2, revoked: 1 });
    await db.query('ANALYZE "RefreshToken","SignInAttempt"');
    await sizes("after");
    await db.query('VACUUM ANALYZE "RefreshToken","SignInAttempt"');
    await sizes("vacuum");
    after.forEach((p, i) =>
      assert(p <= before[i] * 1.1, "latency regression " + i),
    );
  } finally {
    await writer.onModuleDestroy();
  }
}).catch((e) => {
  console.error(
    e.name,
    e.code,
    e.stack
      ?.split("\n")
      .filter((l) => l.includes("asr-"))
      .slice(-3),
  );
  process.exitCode = 1;
});
