// Disposable loopback only. Do not log requests, credentials, SQL or plans with literals.
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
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

const { spawn } = require("node:child_process");
const { once } = require("node:events");
const { setTimeout: wait } = require("node:timers/promises");
const db = new Client({ connectionString: url.href });
const password = randomUUID();
const children = new Map();
let unsafe = false;
const base = (n) => "http://127.0.0.1:" + (4201 + n) + "/api/";
async function start(n, extra = {}) {
  const child = spawn(
    process.execPath,
    ["--unhandled-rejections=strict", "dist/src/main.js"],
    {
      cwd: require("node:path").resolve(__dirname, "../nestbackend"),
      env: { ...process.env, PORT: String(4201 + n), ...extra },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  children.set(n, child);
  for (const stream of [child.stdout, child.stderr])
    stream.on("data", (chunk) => {
      if (
        chunk.includes(password) ||
        /unhandledrejection|uncaughtexception/i.test(chunk.toString())
      )
        unsafe = true;
    });
  for (let i = 0; i < 100; i++) {
    if (child.exitCode !== null) throw Error("server exit " + child.exitCode);
    if (
      await fetch(base(n) + "health/live", {
        signal: AbortSignal.timeout(1000),
      })
        .then((r) => r.ok)
        .catch(() => false)
    )
      return;
    await wait(200);
  }
  throw Error("startup timeout");
}
async function stop(n) {
  const c = children.get(n);
  if (!c) return;
  children.delete(n);
  if (c.exitCode !== null || c.signalCode) {
    unsafe = true;
    return;
  }
  const done = once(c, "exit");
  c.kill("SIGKILL");
  await done;
}
async function request(
  n,
  path,
  body,
  access,
  expected = body ? 201 : 200,
  options = {},
) {
  const id = randomUUID();
  const res = await fetch(base(n) + "auth/" + path, {
    method: body ? "POST" : "GET",
    headers: {
      "content-type": "application/json",
      "x-request-id": id,
      ...(access ? { authorization: "Bearer " + access } : {}),
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(6000),
    ...options,
  });
  assert.equal(res.status, expected, path + " status " + res.status);
  if (options.discard) {
    await res.body.cancel();
    return;
  }
  const data = await res.json();
  if (expected >= 400) {
    assert.equal(res.headers.get("x-request-id"), id);
    assert(
      !/passwordHash|accessToken|refreshToken|postgresql:/.test(
        JSON.stringify(data),
      ),
    );
    assert(!JSON.stringify(data).includes(password));
  }
  return data;
}
const email = "lab@example.com";
const login = (n = 0) => request(n, "login", { email, password });
const refresh = (n, t, status = 201, opts) =>
  request(n, "refresh", { refreshToken: t.refreshToken }, null, status, opts);
async function me(n, t, status = 200) {
  const u = await request(n, "me", undefined, t.accessToken, status);
  if (status === 200) assert.equal(u.id, t.user.id);
}
async function run(fn) {
  try {
    await db.connect();
    const hash = await bcrypt.hash(password, 12);
    await db.query(
      'INSERT INTO "User"(id,email,"passwordHash","updatedAt") VALUES(gen_random_uuid(),$1,$2,now()) ON CONFLICT (email) DO UPDATE SET "passwordHash"=$2',
      [email, hash],
    );
    await fn(hash);
  } finally {
    for (const n of children.keys()) await stop(n);
    await db.end();
  }
  assert(!unsafe, "server exit or unsafe output");
}
module.exports = {
  db,
  start,
  stop,
  request,
  base,
  login,
  refresh,
  me,
  run,
  password,
  load,
  wait,
};
