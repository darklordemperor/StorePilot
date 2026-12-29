const { Test } = require(
    require.resolve('@nestjs/testing', {
      paths: [process.cwd() + '/nestbackend'],
    }),
  ),
  { randomUUID } = require('crypto');
if (
  !process.env.STOREPILOT_TEST_DATABASE_URL ||
  process.env.DATABASE_URL !== process.env.STOREPILOT_TEST_DATABASE_URL
)
  throw Error('Both test URLs must match');
const url = new URL(process.env.DATABASE_URL);
if (url.hostname !== '127.0.0.1' || !url.pathname.endsWith('_test'))
  throw Error('disposable only');
process.env.JWT_SECRET = randomUUID();
process.env.THROTTLE_DISABLED = 'true';
const { AppModule } = require('../nestbackend/dist/src/app.module.js');
const {
  apiValidation,
} = require('../nestbackend/dist/src/common/api-validation.js');
async function main() {
  const app = (
    await Test.createTestingModule({ imports: [AppModule] }).compile()
  ).createNestApplication({ logger: false });
  app.setGlobalPrefix('api');
  app.useGlobalPipes(apiValidation);
  await app.listen(0, '127.0.0.1');
  try {
    const root = (await app.getUrl()) + '/api';
    const res = await fetch(root + '/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'manager@storepilot.local',
        password: 'password123',
      }),
    });
    if (!res.ok) throw Error(String(res.status));
    const headers = {
      Authorization: 'Bearer ' + (await res.json()).accessToken,
    };
    const db = app.get(
      require('../nestbackend/dist/src/prisma/prisma.service.js').PrismaService,
    );
    const { storeId } = await db.user.findFirstOrThrow({
      where: { email: 'manager@storepilot.local' },
    });
    const ids = await db.customer.findMany({
      where: { storeId, name: { startsWith: 'ScaleCRM ' } },
      orderBy: { name: 'asc' },
      select: { id: true },
    });
    if (ids.length !== 1000) throw Error('missing scale fixture');
    let seq = 0;
    async function probe(label, path, workers, requests, duration = 0) {
      const times = [],
        until = Date.now() + duration;
      let bytes = 0,
        issued = 0;
      async function hit() {
        const id = ids[seq++ % ids.length].id,
          t = performance.now();
        const r = await fetch(root + '/crm/' + path.replace('{id}', id), {
          headers,
        });
        const s = await r.text();
        if (!r.ok) throw Error(label + ' ' + r.status);
        bytes = Math.max(bytes, Buffer.byteLength(s));
        return performance.now() - t;
      }
      await hit();
      await Promise.all(
        Array.from({ length: workers }, async () => {
          while (issued < requests || Date.now() < until) {
            issued++;
            times.push(await hit());
            if (duration) await new Promise((r) => setTimeout(r, 100));
          }
        }),
      );
      times.sort((a, b) => a - b);
      console.log(
        JSON.stringify({
          label,
          workers,
          n: times.length,
          maxBytes: bytes,
          p50: +times[Math.ceil(times.length * 0.5) - 1].toFixed(2),
          p95: +times[Math.ceil(times.length * 0.95) - 1].toFixed(2),
        }),
      );
    }
    const path = 'profile?customerId={id}&days=365';
    await probe('load', path, 2, 120);
    await probe('stress', path, 6, 240);
    await probe(
      'benefits',
      'benefits?storeId=' + storeId + '&customerId={id}',
      1,
      20,
    );
    await probe('report', 'report?storeId=' + storeId + '&limit=10', 1, 20);
    if (process.argv.includes('--soak'))
      await probe('soak', path, 2, 1, 180000);
  } finally {
    await app.close();
  }
}
main().catch((e) => {
  console.error(e.message.slice(0, 90));
  process.exitCode = 1;
});
