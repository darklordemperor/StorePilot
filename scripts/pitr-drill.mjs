import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { docker } from "./production.mjs";
import { setTimeout as sleep } from "node:timers/promises";

export async function pitr(project, image, compose, sql) {
  const exec = (...args) =>
    compose(["exec", "-T", "-u", "postgres", "postgres", ...args]);
  sql(
    "CREATE TABLE recovery_marker (id int primary key, at timestamptz default clock_timestamp())",
  );
  const base = exec("sh", "/pitr.sh", "base");
  sql("INSERT INTO recovery_marker VALUES (1)");
  await sleep(100);
  const target = sql(
    "SELECT to_char(clock_timestamp() at time zone 'UTC','YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"')",
  );
  await sleep(100);
  sql("INSERT INTO recovery_marker VALUES (2)");
  const wal = sql("SELECT pg_walfile_name(pg_current_wal_lsn())");
  assert.match(wal, /^[A-F0-9]{24}$/);
  sql("SELECT pg_switch_wal()");
  for (
    let i = 0;
    i < 50 && sql("SELECT last_archived_wal FROM pg_stat_archiver") !== wal;
    i++
  )
    await sleep(200);
  assert.equal(sql("SELECT last_archived_wal FROM pg_stat_archiver"), wal);
  const archiveLagMs = Number(
    sql(
      "SELECT round(extract(epoch from (last_archived_time-at))*1000) FROM pg_stat_archiver,recovery_marker WHERE id=2",
    ),
  );
  const storageKiB = Number(exec("du", "-sk", "/archive").split(/\s/)[0]);
  const volume = project + "_replay";
  const name = project + "-replay";
  const mount = [
    "-v",
    project + "_wal:/archive:ro",
    "-v",
    volume + ":/var/lib/postgresql/data",
    "--network",
    "none",
  ];
  docker(["volume", "create", volume]);
  try {
    const start = Date.now();
    docker([
      "run",
      "--rm",
      ...mount,
      "-v",
      process.cwd() + "/scripts/pitr.sh:/pitr.sh:ro",
      image,
      "sh",
      "-ec",
      'chown postgres "$PGDATA"; exec su-exec postgres sh /pitr.sh restore "$1" "$2"',
      "restore",
      base,
      target,
    ]);
    // Make the archive unreachable for the first boot only.
    docker([
      "run",
      "-d",
      "--name",
      name,
      ...mount,
      image,
      "postgres",
      "-c",
      "restore_command=/bin/false",
    ]);
    assert.notEqual(docker(["wait", name]), "0");
    const failure = docker(["inspect", "-f", "{{.State.ExitCode}}", name]);
    const { stderr } = spawnSync("docker", ["logs", name], {
      encoding: "utf8",
      windowsHide: true,
    });
    assert.match(
      stderr,
      /recovery ended before configured recovery target was reached/,
    );
    docker(["rm", name]);
    const replay = Date.now();
    docker(["run", "-d", "--name", name, ...mount, image]);
    const query = [
      "exec",
      name,
      "psql",
      "-U",
      "pilot_admin",
      "-d",
      "pilot",
      "-XAtc",
    ];
    for (let i = 0; i < 40; i++) {
      await sleep(300);
      try {
        if (docker([...query, "select pg_is_in_recovery()"]) === "f") break;
      } catch {}
    }
    assert.equal(docker([...query, "select pg_is_in_recovery()"]), "f");
    const markers = docker([...query, "select id from recovery_marker"]);
    assert.equal(markers, "1");
    const rpoMs = Number(
      docker([
        ...query,
        "select round(extract(epoch from ('" +
          target +
          "'::timestamptz-at))*1000) from recovery_marker",
      ]),
    );
    return {
      base,
      target,
      wal,
      archiveLagMs,
      storageKiB,
      missingWalExit: failure,
      markers,
      rpoMs,
      replayMs: Date.now() - replay,
      exerciseMs: Date.now() - start,
    };
  } finally {
    if (docker(["ps", "-aq", "--filter", "name=^/" + name + "$"]))
      docker(["rm", "-f", name]);
    docker(["volume", "rm", volume]);
  }
}
