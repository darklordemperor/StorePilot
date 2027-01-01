const assert = require("node:assert/strict");
const { setTimeout: delay } = require("node:timers/promises");

module.exports = async function contention({
  Client,
  connectionString,
  branchId,
  ids,
  checkout,
}) {
  const blocker = new Client({
    connectionString,
    statement_timeout: 3000,
    idle_in_transaction_session_timeout: 8000,
  });
  const observer = new Client({ connectionString, statement_timeout: 3000 });
  const items = ids
    .slice(0, 2)
    .map((productId) => ({ productId, quantity: 1 }));
  const deadlocks = async () =>
    Number(
      (
        await observer.query(
          "SELECT deadlocks FROM pg_stat_database WHERE datname=current_database()",
        )
      ).rows[0].deadlocks,
    );
  try {
    await blocker.connect();
    await observer.connect();
    const before = await deadlocks();
    await blocker.query("BEGIN");
    const locked = await blocker.query(
      'SELECT id FROM "InventoryStock" WHERE "branchId"=$1 AND "productId"=$2 FOR UPDATE',
      [branchId, ids[0]],
    );
    assert.equal(locked.rowCount, 1);
    const started = performance.now();
    const pending = Promise.allSettled([checkout(items)]);
    let wait;
    try {
      const inspect = async () =>
        (
          await observer.query(
            `
        SELECT l.locktype, EXTRACT(epoch FROM clock_timestamp()-l.waitstart)*1000 AS ms
        FROM pg_locks l JOIN pg_stat_activity a USING(pid)
        WHERE NOT l.granted AND a.datname=current_database() AND a.wait_event_type='Lock'
        AND $1::int=ANY(pg_blocking_pids(l.pid))`,
            [blocker.processID],
          )
        ).rows[0];
      while (performance.now() - started < 3000) {
        if (await inspect()) {
          await delay(100);
          wait = await inspect();
          break;
        }
        await delay(10);
      }
    } finally {
      await blocker.query("ROLLBACK");
    }
    const [result] = await pending;
    if (result.status === "rejected") throw result.reason;
    assert(wait && Number(wait.ms) > 0, "No blocked checkout observed");
    const blockedMs = Math.round(performance.now() - started);
    const pairMs = [];
    for (let i = 0; i < 5; i++) {
      const start = performance.now();
      const pair = await Promise.allSettled([
        checkout(items),
        checkout(items.slice().reverse()),
      ]);
      for (const outcome of pair)
        if (outcome.status === "rejected") throw outcome.reason;
      pairMs.push(Math.round(performance.now() - start));
    }
    await delay(1100);
    const delta = (await deadlocks()) - before;
    assert.equal(delta, 0);
    return {
      lock: wait.locktype,
      observedWaitMs: Number(wait.ms),
      blockedMs,
      pairMs,
      deadlocks: delta,
    };
  } finally {
    await blocker.end();
    await observer.end();
  }
};
