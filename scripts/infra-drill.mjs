import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { createServer } from "node:net";
import { once } from "node:events";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { docker, images, passwords, stack } from "./production.mjs";

const secret = () => randomBytes(32).toString("hex");
const project = "pilotcheck" + secret().slice(0, 14);
const server = createServer();
server.listen(0, "127.0.0.1");
await once(server, "listening");
const port = String(server.address().port);
server.close();
const env = { PILOT_ORIGIN: "https://pilot.example", PILOT_PORT: port };
for (const k of passwords) env[k] = secret();
const local = [
  "storepilot-infra-api:check",
  "storepilot-infra-web:check",
  "postgres:16-alpine",
  "nginx:alpine",
  "storepilot-infra-backup:check",
];
for (const [i, k] of images.entries()) {
  env[k] = docker([
    "image",
    "inspect",
    local[i],
    "--format",
    "{{index .RepoDigests 0}}",
  ]);
}
const { compose, preflight, up } = stack(env, project);
const result = { images: Object.fromEntries(images.map((k) => [k, env[k]])) };
const admin = (sql) =>
  compose(
    [
      "exec",
      "-T",
      "postgres",
      "psql",
      "-XAt",
      "-v",
      "ON_ERROR_STOP=1",
      "-U",
      "pilot_admin",
      "-d",
      "pilot",
    ],
    sql,
  );
const inspect = (name) =>
  JSON.parse(docker(["inspect", compose(["ps", "-aq", name])]))[0];
const request = (path) =>
  fetch("http://127.0.0.1:" + port + path, {
    signal: AbortSignal.timeout(4000),
  });
const backup = (args, input, fail = false) =>
  compose(["run", "--rm", "--no-deps", "-T", ...args], input, fail);
const started = performance.now();
function log(key, value) {
  result[key] = value;
  console.log(key, value);
}
async function eventually(check, ms = 30000) {
  const start = performance.now();
  while (performance.now() - start < ms) {
    if (await check()) return Math.round(performance.now() - start);
    await sleep(400);
  }
  throw Error("Recovery deadline exceeded");
}

preflight();
assert.throws(() =>
  stack(
    { ...env, PILOT_WEB_IMAGE: "missing@sha256:" + secret() },
    project,
  ).preflight(),
);
assert.equal(
  docker([
    "ps",
    "-aq",
    "--filter",
    "label=com.docker.compose.project=" + project,
  ]),
  "",
);
log("preflight", true);
try {
  compose(["up", "-d", "--wait", "postgres"]);
  const wrong = stack({ ...env, PILOT_ADMIN_PASSWORD: secret() }, project);
  wrong.compose(["up", "-d", "--no-recreate", "backend"], undefined, true);
  assert.equal(inspect("migrate").State.ExitCode, 1);
  assert.equal(inspect("backend").State.Running, false);
  log("blockedMigration", true);
  up();
  const scheduled = inspect("backup");
  assert(scheduled.State.Running);
  assert.equal(scheduled.RestartCount, 0);
  assert.equal(scheduled.Config.Env.includes("BACKUP_INTERVAL_HOURS=24"), true);
  compose(["stop", "-t", "3", "backup"]);
  log("schedulerStarted", true);
  assert.equal(inspect("migrate").State.ExitCode, 0);
  assert.equal(inspect("grants").State.ExitCode, 0);
  const applied =
    'SELECT count(*) FROM "_prisma_migrations" WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL';
  const count = Number(admin(applied));
  assert(count > 0);
  compose(["run", "--rm", "--no-deps", "-T", "migrate"]);
  assert.equal(Number(admin(applied)), count);
  log("migrations", [count, count]);
  const dbCommand = [
    "run",
    "--rm",
    "-T",
    "--no-deps",
    "--entrypoint",
    "/bin/sh",
    "grants",
    "-ec",
    'export PGPASSWORD="$RUNTIME_PASSWORD"; exec psql -XAt -v ON_ERROR_STOP=1 -U pilot_app',
  ];
  const asApp = (sql, fail = false) => compose(dbCommand, sql, fail);
  assert.equal(asApp("SELECT current_user;"), "pilot_app");
  asApp("CREATE TABLE public.not_allowed(id int);", true);
  asApp('SELECT * FROM "_prisma_migrations";', true);
  asApp(`INSERT INTO "Store"(id,name,"updatedAt") VALUES ('demo','Recovery',now());
    INSERT INTO "Branch"(id,name,"storeId","updatedAt") VALUES ('branch','Main','demo',now());
    INSERT INTO "SalesOrder"(id,"orderNumber","storeId","branchId","totalAmount","completedAt","updatedAt")
    VALUES ('first','ONE','demo','branch',125.75,now(),now());`);
  const totals =
    'SELECT count(*) || chr(47) || sum("totalAmount")::numeric(18,2) FROM "SalesOrder";';
  assert.equal(asApp(totals), "1/125.75");
  log("runtimeGrants", true);
  for (const service of ["postgres", "frontend", "backend", "gateway"]) {
    const record = inspect(service);
    const config = record.HostConfig;
    assert(config.Memory > 0 && config.NanoCpus > 0 && config.PidsLimit > 0);
    assert.equal(config.LogConfig.Config["max-file"], "3");
    assert.equal(config.LogConfig.Config["max-size"], "10m");
    if (service !== "gateway")
      assert.deepEqual(Object.keys(config.PortBindings ?? {}), []);
    else assert.equal(config.PortBindings["80/tcp"][0].HostIp, "127.0.0.1");
    if (["backend", "frontend"].includes(service)) {
      assert(config.ReadonlyRootfs && config.CapDrop.includes("ALL"));
      assert.equal(record.Config.User, "1000:1000");
      assert(config.SecurityOpt.includes("no-new-privileges:true"));
      assert.equal(compose(["exec", "-T", service, "id", "-u"]), "1000");
      compose(
        ["exec", "-T", service, "touch", "/app/not-writable"],
        undefined,
        true,
      );
    }
  }
  for (const [path, status] of [
    ["/login", 200],
    ["/api/health/ready", 200],
    ["/api/metrics", 403],
  ]) {
    const response = await request(path);
    assert.equal(response.status, status, path);
    await response.text();
  }
  log("gatewayAndLimits", true);
  compose([
    "exec",
    "-T",
    "backend",
    "sh",
    "-ec",
    "echo pilot-marker > /app/uploads/probe.txt",
  ]);
  const before = inspect("backend").Id;
  compose(["up", "-d", "--wait", "--no-deps", "--force-recreate", "backend"]);
  assert.notEqual(inspect("backend").Id, before);
  assert.equal(
    compose(["exec", "-T", "backend", "cat", "/app/uploads/probe.txt"]),
    "pilot-marker",
  );
  compose(["exec", "-T", "gateway", "nginx", "-s", "reload"]);
  log("uploadSurvives", true);
  compose(["stop", "-t", "5", "postgres"]);
  const live = await request("/api/health/live");
  assert.equal(live.status, 200);
  const failed = await request("/api/health/ready");
  assert.equal(failed.status, 503);
  assert.deepEqual(Object.keys(await failed.json()).sort(), [
    "code",
    "message",
    "path",
    "statusCode",
    "timestamp",
  ]);
  const recovery = performance.now();
  compose(["start", "postgres"]);
  await eventually(async () => (await request("/api/health/ready")).ok);
  const recovered = Math.round(performance.now() - recovery);
  assert(recovered < 30000);
  log("outage", {
    live: live.status,
    ready: failed.status,
    recoveredMs: recovered,
  });
  await recoveryDrill(totals);
} finally {
  compose(["down", "--volumes", "--timeout", "5"]);
  for (const type of ["container", "volume", "network"]) {
    assert.equal(
      docker([
        type,
        "ls",
        "-q",
        "--filter",
        "label=com.docker.compose.project=" + project,
      ]),
      "",
    );
  }
  log("cleanup", true);
}
result.totalMs = Math.round(performance.now() - started);
const output = resolve(import.meta.dirname, "../output/infra");
mkdirSync(output, { recursive: true });
writeFileSync(
  resolve(output, "results.json"),
  JSON.stringify(result, null, 2) + "\n",
);

async function recoveryDrill(totals) {
  const start = performance.now();
  backup(["backup", "once"]);
  log("backupMs", Math.round(performance.now() - start));
  admin(`INSERT INTO "SalesOrder"(id,"orderNumber","storeId","branchId","totalAmount","completedAt","updatedAt")
    VALUES ('later','TWO','demo','branch',20.50,now(),now());`);
  const verify = String.raw`set -eu
set -o pipefail
set -- /backups/*.dump.gpg
test "$#" -eq 1 && test -s "$1"
archive=$1
set -- /backups/*-images.tar.gpg
test "$#" -eq 1 && test -s "$1"
export GNUPGHOME=/tmp/restore-keys
mkdir -m 700 "$GNUPGHOME"
printf '%s' "$BACKUP_PASSWORD" > "$GNUPGHOME/password"
decode() { gpg --quiet --batch --no-tty --pinentry-mode loopback --passphrase-file "$GNUPGHOME/password" --decrypt "$1"; }
decode "$archive" | pg_restore --no-owner --exit-on-error -d pilot_recovered
decode "$1" | tar -xOf - ./probe.txt | grep -qx pilot-marker`;
  const args = ["--entrypoint", "/bin/sh", "backup", "-ec", verify];
  admin("CREATE DATABASE pilot_recovered");
  try {
    const wrong = stack({ ...env, PILOT_BACKUP_PASSWORD: secret() }, project);
    wrong.compose(["run", "--rm", "--no-deps", "-T", ...args], undefined, true);
    const restore = performance.now();
    backup(args);
    const recovered = compose([
      "exec",
      "-T",
      "postgres",
      "psql",
      "-XAt",
      "-U",
      "pilot_admin",
      "-d",
      "pilot_recovered",
      "-c",
      totals,
    ]);
    assert.equal(recovered, "1/125.75");
    assert.equal(admin(totals), "2/146.25");
    log("restore", {
      ms: Math.round(performance.now() - restore),
      recovered,
      source: admin(totals),
      wrongKeyRejected: true,
      uploadMatched: true,
    });
  } finally {
    admin("DROP DATABASE pilot_recovered");
  }
}
