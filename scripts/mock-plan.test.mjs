import test from "node:test";
import assert from "node:assert/strict";
import { plan, pilot, id } from "./mock-plan.mjs";

import { demand, calendar } from "./mock-demand.mjs";
import { sizes, settings, capacity, estimate } from "./mock-profile.mjs";
import { insertBatches } from "./mock-small.mjs";

const end = "2026-12-26";
test("replay a seed without relying on today's date or timezone", () => {
  const orders = plan(42, end);
  assert.deepEqual(orders, plan(42, end));
  assert.notDeepEqual(orders, plan(43, end));
  for (const seed of [-1, NaN, 0.5, 2 ** 32])
    assert.throws(() => plan(seed, end));
  assert.throws(() => plan(1, "2026-02-30"));
});
test("pilot covers all tenants, outcomes and basket sizes", () => {
  const orders = plan(42, end);
  assert.equal(new Set(orders.map((o) => o.number)).size, pilot.orders);
  assert.equal(new Set(orders.map((o) => o.items.length)).size, 5);
  assert.equal(new Set(orders.map((o) => o.outcome)).size, 4);
  assert.equal(new Set(orders.map((o) => o.method)).size, 4);
  assert.equal(new Set(orders.map((o) => o.store + ":" + o.branch)).size, 4);
  assert.ok(orders.some((o) => o.customer === null));
  const customers = orders
    .filter((o) => o.customer !== null)
    .map((o) => o.store + ":" + o.customer);
  assert.ok(customers.length > new Set(customers).size);
  for (const [i, o] of orders.entries()) {
    assert.ok(
      o.instant >= Date.parse(end) - (pilot.days - 1) * 86400000 &&
        o.instant < Date.parse(end) + 86400000,
    );
    if (i) assert.ok(o.instant >= orders[i - 1].instant);
    const valid = new Set(
      Array.from({ length: pilot.products }, (_, n) => id(4, o.store, n)),
    );
    assert.equal(new Set(o.items.map((x) => x.productId)).size, o.items.length);
    assert.ok(o.items.every((x) => valid.has(x.productId) && x.quantity > 0));
  }
});

test("profile bounds and capacity checks fail closed before writing", () => {
  const config = settings({ MOCK_PROFILE: "small" });
  const report = estimate(config);
  assert.equal(report.rows.orders, 100000);
  assert.equal(report.rows.movements, 500000);
  assert.equal(report.rows.users, 100);
  assert.equal(settings({}).profile, "pilot");
  for (const env of [
    { MOCK_PROFILE: "other" },
    { MOCK_BATCH: "0" },
    { MOCK_BATCH: "1001" },
    { MOCK_WORKERS: "5" },
    { MOCK_WORKERS: "1.5" },
  ]) {
    assert.throws(() => settings(env));
  }
  const { requiredMiB: disk, memoryMiB: ram } = report;
  capacity(report, disk, disk, ram);
  for (const args of [
    [disk - 1, disk, ram],
    [disk, disk - 1, ram],
    [disk, disk, ram - 1],
    [NaN, disk, ram],
  ]) {
    assert.throws(() => capacity(report, ...args));
  }
});

test("bounded inserts include the tail and propagate duplicate failures", async () => {
  const batches = [];
  const model = {
    createMany: async ({ data }) => {
      batches.push(data);
    },
  };
  await insertBatches(model, [1, 2, 3, 4, 5], 2);
  assert.deepEqual(batches, [[1, 2], [3, 4], [5]]);
  await assert.rejects(
    insertBatches(
      {
        createMany: async () => {
          throw Error("duplicate");
        },
      },
      [1],
      1,
    ),
    /duplicate/,
  );
});
test("Small imports preserve UUIDs and refuse to initialize a populated ledger", async () => {
  const { importSmall } = await import("./mock-small.mjs");
  const config = {
    size: { stores: 1, branches: 1, products: 1 },
    workers: 1,
    batch: 100,
  };
  const single = {
    store: 0,
    branch: 0,
    instant: Date.parse(end),
    customer: null,
    method: "QR",
    items: [{ productId: id(4, 0, 0), quantity: 2 }],
  };
  const orders = ["COMPLETED", "CANCELLED", "REFUNDED", "DRAFT"].map(
    (outcome, i) => ({
      ...single,
      number: "SMALL-" + String(i + 1).padStart(6, "0"),
      outcome,
    }),
  );
  const tables = {};
  const tx = {};
  for (const t of [
    "salesOrder",
    "salesOrderItem",
    "salesRefund",
    "salesRefundLine",
    "inventoryStock",
    "stockMovement",
  ]) {
    tables[t] = [];
    tx[t] = { createMany: async ({ data }) => tables[t].push(...data) };
  }
  const db = { $transaction: (fn) => fn(tx) };
  class Snapshot {
    async snapshotStockCount() {
      return [{ expected: 0, movementCount: tables.stockMovement.length }];
    }
  }
  const run = () =>
    importSmall(db, Snapshot, orders, new Date("2026-10-01"), config);
  await run();
  const uuid =
    /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
  for (const row of [
    ...tables.salesOrder,
    ...tables.salesOrderItem,
    ...tables.salesRefund,
  ])
    assert.match(row.id, uuid);
  assert.equal(
    tables.salesRefundLine[0].salesOrderItemId,
    tables.salesOrderItem[2].id,
  );
  assert.equal(tables.stockMovement.filter((m) => m.type === "SALE").length, 3);
  assert.equal(
    tables.stockMovement.filter((m) => m.type === "RETURN").length,
    2,
  );
  assert.equal(tables.inventoryStock[0].quantity, 24);
  await assert.rejects(run(), /already populated/);
  assert.equal(tables.inventoryStock.length, 1);
  assert.equal(tables.stockMovement.length, 7);
});

test("seasonal calendar respects precedence, leap days and configurable windows", () => {
  assert.deepEqual(
    calendar("2024-03-01", 2, "02-29").map((d) => d.type),
    ["holiday", "weekday"],
  );
  assert.equal(calendar("2026-12-10", 1, "12-10")[0].type, "holiday");
  assert.equal(calendar("2026-12-10", 1, "01-01")[0].type, "campaign");
  assert.throws(() => calendar(end, 90, "02-30"));
  assert.throws(() => calendar("2025-02-29", 90));
});
test("cohorts replay deterministically across windows, profiles and seeds", () => {
  const a = demand(42, end, sizes.small, 0);
  assert.deepEqual(a.summary, demand(42, end, sizes.small, 0).summary);
  assert.notDeepEqual(a.summary, demand(7, end, sizes.small, 0).summary);
  assert.throws(() => demand(-1, end, sizes.small, 0));
  for (const size of Object.values(sizes).slice(1)) {
    for (const seed of [7, 42, 43]) {
      const { orders, summary } = demand(
        seed,
        "2025-06-30",
        size,
        size.stores - 1,
        "04-13,04-14",
      );
      assert.equal(orders.length, size.orders / size.stores);
      assert.equal(
        summary.firstVisits + summary.repeats,
        orders.filter((o) => o.customer !== null).length,
      );
      assert.equal(
        summary.categories.reduce((a, b) => a + b),
        orders.reduce((n, o) => n + o.items.length, 0),
      );
      assert.ok(summary.groups.holiday > 0);
    }
  }
});
test("identifier ranges and disk checks cover every configured store", () => {
  const ids = new Set();
  for (let s = 0; s < sizes.enterprise.stores; s++)
    for (let kind = 1; kind <= 9; kind++) {
      for (const n of [0, 49999]) ids.add(id(kind, s, n));
    }
  assert.equal(ids.size, 500 * 9 * 2);
  for (const profile of ["medium", "large", "enterprise"]) {
    const report = estimate(settings({ MOCK_PROFILE: profile }));
    assert.equal(report.rows.movements, report.rows.orders * 5);
    assert.throws(
      () => capacity(report, report.requiredMiB - 1, 1e6, 1e5),
      /disk/,
    );
  }
});
