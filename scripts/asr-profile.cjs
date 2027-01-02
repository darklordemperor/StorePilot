// Disposable loopback only. Do not log requests, credentials, SQL or plans with literals.
const assert = require("node:assert/strict");
const { randomUUID, createHash } = require("node:crypto");
const { monitorEventLoopDelay } = require("node:perf_hooks");
const load = require("node:module").createRequire(
  require("node:path").resolve(__dirname, "../nestbackend/package.json"),
);
const url = new URL(process.env.STOREPILOT_TEST_DATABASE_URL);
assert(
  url.hostname === "127.0.0.1" &&
    url.pathname === "/pilot_asr_test" &&
    !url.search &&
    url.href === process.env.DATABASE_URL,
);
Object.assign(process.env, {
  JWT_SECRET: randomUUID(),
  JWT_KEYS: "",
  THROTTLE_DISABLED: "true",
  JOB_PROCESSING_ENABLED: "false",
  OUTBOX_ENABLED: "false",
  OBS_BUSINESS_ENABLED: "false",
  REDIS_URL: "",
  DB_POOL_MAX: "8",
  API_ERROR_LOG_FILE: "output/asr/errors.jsonl",
});
const { Client } = load("pg");
const bcrypt = load("bcrypt");
const { JwtService } = load("@nestjs/jwt");
const { Test } = load("@nestjs/testing");
const { AppModule } = load("./dist/src/app.module.js");
const { PrismaService } = load("./dist/src/prisma/prisma.service.js");
const { apiValidation } = load("./dist/src/common/api-validation.js");
const { ApiExceptionFilter } = load(
  "./dist/src/common/filters/api-exception.filter.js",
);
const now = () => performance.now();
let row;
function probe(target, name, category) {
  const original = target[name];
  target[name] = function (...args) {
    const sample = row;
    if (!sample) return original.apply(this, args);
    const start = now();
    let key = category;
    if (!key) {
      sample.sql++;
      const sql = String(args[0].text ?? args[0]).trim();
      key =
        sql
          .match(/^(\w+).*?(?:FROM|INTO|UPDATE)\s+"(?:public"\.")?(\w+)"/is)
          ?.slice(1)
          .join(" ") || sql.split(" ")[0].slice(0, 10);
      if (sql.startsWith("BEGIN")) sample.begin = start;
      if (sql.startsWith("UPDATE")) key = "update";
    }
    const callback = args.at(-1);
    if (typeof callback === "function") {
      args[args.length - 1] = function (...values) {
        sample.cost[key] = (sample.cost[key] || 0) + now() - start;
        return callback.apply(this, values);
      };
    }
    const p = original.apply(this, args);
    if (!p?.then) return p;
    return p.then((result) => {
      sample.cost[key] = (sample.cost[key] || 0) + now() - start;
      if (key === "COMMIT") sample.tx = now() - sample.begin;
      return result;
    });
  };
}
probe(Client.prototype, "query");
probe(bcrypt, "compare", "password");
probe(JwtService.prototype, "signAsync", "sign");
const round = (x) => +x.toFixed(3);
function stats(a) {
  const sorted = a.slice().sort((a, b) => a - b);
  return [0.5, 0.95, 0.99].map((q) =>
    round(sorted[Math.ceil(a.length * q) - 1]),
  );
}
async function main() {
  const app = (
    await Test.createTestingModule({ imports: [AppModule] }).compile()
  ).createNestApplication({ logger: false });
  const db = app.get(PrismaService);
  app.setGlobalPrefix("api");
  app.useGlobalPipes(apiValidation);
  app.useGlobalFilters(new ApiExceptionFilter());
  try {
    await app.listen(0, "127.0.0.1");
    const root = (await app.getUrl()) + "/api/auth/";
    const email = randomUUID() + "@example.invalid",
      password = randomUUID();
    const passwordHash = await bcrypt.hash(password, 12);
    const user = await db.user.create({
      data: { email, passwordHash, role: "OWNER" },
    });
    const filler = await db.user.upsert({
      where: { email: "asr-fixture@example.invalid" },
      create: {
        email: "asr-fixture@example.invalid",
        passwordHash,
        role: "STAFF",
        isBanned: true,
      },
      update: {},
    });
    if (!(await db.refreshToken.count({ where: { userId: filler.id } }))) {
      await db.$executeRaw`INSERT INTO "RefreshToken"(id,"familyId","tokenHash","expiresAt","userId","updatedAt")
 SELECT gen_random_uuid(),gen_random_uuid(),repeat(md5(n::text),2),now()-interval '2 days',${filler.id},now() FROM generate_series(1,100000)n`;
    }
    assert.equal(
      await db.refreshToken.count({ where: { userId: filler.id } }),
      100000,
    );
    await db.$executeRaw`ANALYZE "RefreshToken"`;
    async function http(route, body, token) {
      const res = await fetch(root + route, {
        method: body ? "POST" : "GET",
        headers: {
          "content-type": "application/json",
          ...(token && { Authorization: "Bearer " + token }),
        },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(10000),
      });
      const result = await res.json();
      assert.equal(
        res.status,
        body ? 201 : 200,
        route + " " + res.status + " " + result.code,
      );
      return result;
    }
    const samples = { login: [], refresh: [], me: [], logout: [] },
      cold = {};
    const delay = monitorEventLoopDelay({ resolution: 5 });
    delay.enable();
    let waiting = 0;
    const sampler = setInterval(() => {
      waiting = Math.max(waiting, db.pool.waitingCount);
    }, 10);
    sampler.unref();
    const cpu = process.cpuUsage();
    for (let i = -1; i < 100; i++) {
      let state;
      for (const route of Object.keys(samples)) {
        row = { sql: 0, cost: {} };
        const start = now();
        const response =
          route === "login"
            ? await http(route, { email, password })
            : route === "me"
              ? await http(route, null, state.accessToken)
              : await http(route, { refreshToken: state.refreshToken });
        row.ms = now() - start;
        if (route === "login" || route === "refresh") state = response;
        if (i < 0) cold[route] = round(row.ms);
        else samples[route].push(row);
        row = undefined;
        if (i === -1 && route === "login") {
          const hash = createHash("sha256")
            .update(state.refreshToken)
            .digest("hex");
          const [plan] =
            await db.$queryRaw`EXPLAIN (ANALYZE,BUFFERS,FORMAT JSON) SELECT "userId" FROM "RefreshToken" WHERE "tokenHash"=${hash} LIMIT 1`;
          const scan = plan["QUERY PLAN"][0].Plan.Plans[0];
          console.log(
            "lookup",
            scan["Node Type"],
            scan["Index Name"] || "-",
            scan["Actual Total Time"],
          );
        }
      }
    }
    clearInterval(sampler);
    delay.disable();
    const { user: usr, system } = process.cpuUsage(cpu);
    console.log({
      cpuMs: (usr + system) / 1000,
      lagP95: round(delay.percentile(95) / 1e6),
      waiting,
      cold,
    });
    const total = {};
    for (const [route, rows] of Object.entries(samples)) {
      const costs = {};
      for (const r of rows)
        for (const [key, value] of Object.entries(r.cost)) {
          costs[key] = (costs[key] || 0) + value;
          total[key] = (total[key] || 0) + value;
        }
      console.log(
        JSON.stringify({
          route,
          ms: stats(rows.map((r) => r.ms)),
          sql: stats(rows.map((r) => r.sql)),
          tx: rows[0].tx ? stats(rows.map((r) => r.tx)) : null,
          cost: Object.fromEntries(
            Object.entries(costs).map(([k, v]) => [k, round(v / 100)]),
          ),
        }),
      );
    }
    assert(total.password && total.sign);
    console.log(
      "top5",
      Object.entries(total)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 5)
        .map(([k, v]) => [k, round(v / 100)]),
    );
  } finally {
    await app.close();
  }
}
main().catch((error) => {
  console.error(
    error.name,
    error.code,
    error.stack
      ?.split("\n")
      .filter((line) => line.includes("asr-profile.cjs"))
      .slice(-2),
    error.name === "AssertionError" ? error.message.slice(0, 80) : "",
  );
  process.exitCode = 1;
});
