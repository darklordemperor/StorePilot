const {
  start,
  stop,
  me,
  login,
  refresh,
  request,
  run,
  base,
  email,
  password,
  wait,
  db,
} = require("./asr-fixture.cjs");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { execFileSync } = require("node:child_process");
const redis = process.env.ASR_REDIS;
assert(/^[a-f0-9]{12,64}$/.test(redis));
const settings = {
  DB_STATEMENT_TIMEOUT_MS: "1000",
  REDIS_URL: "redis://127.0.0.1:6379",
  OBS_BUSINESS_ENABLED: "true",
};
async function metrics(up) {
  const response = await fetch(base(0) + "metrics", {
    signal: AbortSignal.timeout(3000),
  });
  assert.equal(response.status, 200);
  const data = await response.text();
  assert(
    data.includes("storepilot_cache_redis_up " + up + "\n"),
    "redis state",
  );
  assert(!data.includes(password) && !data.includes(email));
  return data;
}
async function recover(name, action) {
  const start = Date.now();
  await action();
  const ms = Date.now() - start;
  console.log("Recovery", name, ms, "ms");
  assert(ms < 30000);
}
async function locked(user, action) {
  await db.query("BEGIN");
  try {
    await db.query('SELECT id FROM "User" WHERE id=$1 FOR UPDATE', [user]);
    await action();
  } finally {
    await db.query("ROLLBACK");
  }
}
run(async () => {
  await start(0, settings);
  let t = await login();
  await metrics(1);
  const blockedAt = Date.now();
  await locked(t.user.id, async () => {
    const error = await refresh(0, t, 409);
    assert.equal(error.code, "DATABASE_REQUEST_FAILED");
  });
  assert(Date.now() - blockedAt >= 950 && Date.now() - blockedAt < 5000);
  await recover("db", async () => {
    t = await refresh(0, t);
    await me(0, t);
  });
  execFileSync("docker", ["stop", "-t", "2", redis]);
  try {
    await metrics(0);
    t = await refresh(0, t);
    await me(0, t);
  } finally {
    execFileSync("docker", ["start", redis]);
  }
  await recover("redis", async () => {
    await wait(800);
    await metrics(1);
    await me(0, t);
  });
  await stop(0);
  await recover("restart", async () => {
    await start(0, settings);
    await me(0, t);
  });
  await locked(t.user.id, async () => {
    const ctl = new AbortController();
    const pending = refresh(0, t, 201, { signal: ctl.signal });
    await wait(150);
    const { rows } = await db.query(
      "SELECT pid FROM pg_stat_activity WHERE wait_event_type='Lock' AND datname=current_database()",
    );
    ctl.abort();
    await assert.rejects(pending, { name: "AbortError" });
    assert(rows.length > 0, "no queued request");
  });
  await recover("disconnect", async () => {
    await wait(300);
    t = await refresh(0, t);
    await me(0, t);
  });
  await refresh(0, t, 201, { discard: true });
  await recover("lost response", async () => {
    t = await refresh(0, t);
    await me(0, t);
  });
  const { rows } = await db.query(
    `SELECT id FROM "RefreshToken" WHERE "userId"=$1 AND "revokedAt" IS NULL`,
    [t.user.id],
  );
  assert.equal(rows.length, 1);
  await request(0, "logout", { refreshToken: t.refreshToken });
  await me(0, t, 401);
  await refresh(0, t, 401);
  await recover("revocation", async () => {
    t = await login();
  });
  const other = await login();
  const updated = await request(
    0,
    "password",
    { currentPassword: password, newPassword: randomUUID() },
    t.accessToken,
    200,
    { method: "PATCH" },
  );
  await recover("password", async () => {
    for (const old of [t, other]) {
      await me(0, old, 401);
      await refresh(0, old, 401);
    }
    await me(0, updated);
  });
  await wait(500);
  const data = await metrics(1);
  for (const key of ["pool_waiting", "pool_checked_out"])
    assert(data.includes("storepilot_db_" + key + " 0\n"), key);
  assert(
    data.includes("storepilot_auth_reuse_rejected_total 3\n"),
    "rejection count",
  );
  assert(
    data.includes("storepilot_business_active_sessions "),
    "active families",
  );
  assert(data.includes('route="/api/auth/refresh"'), "route");
  assert(!data.includes(t.refreshToken) && !data.includes(t.accessToken));
}).catch((e) => {
  console.error(
    e.name,
    e.code,
    e.message.slice(0, 70),
    e.stack
      ?.split("\n")
      .filter((l) => l.includes("asr-"))
      .slice(-3),
  );
  process.exitCode = 1;
});
