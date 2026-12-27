import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { plan, categories, id } from "./mock-plan.mjs";

import { settings, estimate } from "./mock-profile.mjs";
import { importSmall, priceCents, insertBatches } from "./mock-small.mjs";

const started = performance.now();
const seed = Number(process.env.MOCK_SEED ?? 42);
const endDay = process.env.MOCK_END_DAY ?? "2026-12-26";
const config = settings();
const { profile, size, batch } = config;
const scaled =
  Boolean(size.users) ||
  (profile === "small" && process.env.MOCK_SEASONAL === "1");
const isBulk = profile !== "pilot";
const orders = scaled ? [] : plan(seed, endDay, size);
const container = process.argv[2];
assert.match(container ?? "", /^[a-f0-9]{64}$/);
const docker = (...args) =>
  execFileSync("docker", args, { encoding: "utf8" }).trim();
assert.equal(
  docker(
    "inspect",
    "-f",
    '{{index .Config.Labels "storepilot.perf"}}',
    container,
  ),
  "isolated",
);
assert.equal(
  docker(
    "inspect",
    "-f",
    '{{index .Config.Labels "storepilot.fixture"}}',
    container,
  ),
  "mock",
);
const mapped = docker("port", container, "5432/tcp");
const url = new URL(process.env.DATABASE_URL);
assert.ok(
  mapped === "127.0.0.1:" + url.port &&
    url.hostname === "127.0.0.1" &&
    url.pathname === "/perf_test" &&
    !url.search,
);
const require = createRequire(
  new URL("../nestbackend/package.json", import.meta.url),
);
const { PrismaClient } = require("./dist/src/generated/prisma/client");
const { PrismaPg } = require("@prisma/adapter-pg");
const {
  SalesOrdersService,
} = require("./dist/src/sales-orders/sales-orders.service");
const {
  InventoryDomainService,
} = require("./dist/src/inventory/inventory-domain.service");
const {
  StatisticsService,
} = require("./dist/src/statistics/statistics.service");
const {
  rebuildStatistics,
} = require("./dist/src/statistics/rebuild-statistics");
// Extend the client before opening transactions so nested writes see the fixture clock.
const base = new PrismaClient({
  adapter: new PrismaPg({ connectionString: url.href }),
});
const opening = new Date(Date.parse(endDay) - size.days * 86400000);
let at = opening;
const list = (value) => (Array.isArray(value) ? value : [value]);
// This single-threaded importer timestamps writes at creation. Never rewrite the ledger.
const db = base.$extends({
  query: {
    $allModels: {
      async $allOperations({ model, operation, args, query }) {
        if (
          ["create", "createMany"].includes(operation) &&
          !["SalesRefundLine"].includes(model)
        ) {
          for (const data of list(args.data)) {
            data.createdAt = at;
            if (model === "SalesOrder") {
              if (data.completedAt) data.completedAt = at;
              for (const line of data.items.create) line.createdAt = at;
            }
          }
        }
        if (model === "SalesOrder" && operation === "update") {
          if (args.data.cancelledAt) args.data.cancelledAt = at;
          args.data.updatedAt = at;
        }
        return query(args);
      },
    },
  },
});
const inventory = new InventoryDomainService();
const sales = new SalesOrdersService(db, inventory, new StatisticsService(db));
const range = (size, make) => Array.from({ length: size }, (_, i) => make(i));

async function setupStore(s, passwordHash) {
  const storeId = id(1, s);
  await db.store.create({
    data: {
      id: storeId,
      name:
        ["City Pantry", "River Cafe", "Orchard", "Corner Shop", "Sunrise"][s] ??
        "Region " + (s + 1),
      currency: "THB",
      timezone: "Asia/Bangkok",
      pointsEarnAmount: 0,
    },
  });
  await db.branch.createMany({
    data: range(size.branches, (b) => ({
      id: id(2, s, b),
      storeId,
      name: ["Market", "Station"][b] ?? "Branch " + (b + 1),
    })),
  });
  await db.user.createMany({
    data: range(isBulk ? (size.users ?? 20) : 1 + 3 * size.branches, (n) => ({
      id: id(3, s, n),
      storeId,
      branchId: n
        ? id(
            2,
            s,
            isBulk
              ? n >= 10
                ? (n - 10) % 10
                : n - 1
              : Math.floor((n - 1) / 3),
          )
        : null,
      role:
        n === 0
          ? "OWNER"
          : (isBulk ? n < 10 : n % 3 === 1)
            ? "MANAGER"
            : "STAFF",
      name: "Demo " + s + "-" + n,
      email: "demo-" + s + "-" + n + "@example.invalid",
      passwordHash,
    })),
  });
  await db.category.createMany({
    data: categories.map((name, n) => ({ id: id(5, s, n), name, storeId })),
  });
  await insertBatches(
    db.product,
    range(size.products, (n) => {
      const cents = priceCents(s, n);
      return {
        id: id(4, s, n),
        name: categories[n % 6] + " " + (1 + Math.floor(n / 6)),
        sku: "SKU-" + s + "-" + n,
        storeId,
        categoryId: id(5, s, n % 6),
        price: (cents / 100).toFixed(2),
        cost: (Math.floor(cents * 0.6) / 100).toFixed(2),
      };
    }),
    batch,
  );
  await insertBatches(
    db.customer,
    range(size.customers, (n) => ({
      id: id(6, s, n),
      storeId,
      name: "Member " + s + "-" + n,
      email: "member-" + s + "-" + n + "@example.invalid",
    })),
    batch,
  );
  if (isBulk) return;
  for (let b = 0; b < size.branches; b++) {
    await db.$transaction(
      async (tx) => {
        for (let n = 0; n < size.products; n++)
          await inventory.createBalance(
            tx,
            {
              productId: id(4, s, n),
              branchId: id(2, s, b),
              quantity: n < 12 ? 500 : 200,
            },
            id(3, s, 1 + 3 * b),
          );
      },
      { timeout: 60000 },
    );
  }
}
async function sell(o) {
  at = new Date(o.instant);
  const order = await sales.create(
    {
      orderNumber: o.number,
      storeId: id(1, o.store),
      branchId: id(2, o.store, o.branch),
      customerId: o.customer === null ? undefined : id(6, o.store, o.customer),
      items: o.items,
      paymentMethod: o.method,
      status: o.outcome === "DRAFT" ? "DRAFT" : "COMPLETED",
    },
    id(3, o.store, 2 + 3 * o.branch + o.staff),
  );
  if (["REFUNDED", "CANCELLED"].includes(o.outcome)) {
    at = new Date(o.instant + 10 * 60000);
    await sales.update(
      order.id,
      { status: o.outcome },
      id(3, o.store, 1 + 3 * o.branch),
    );
  }
}
async function run() {
  assert.equal(await base.store.count(), 0, "Expected an empty fixture");
  const password = randomUUID();
  const passwordHash = await require("bcryptjs").hash(password, 12);
  const [start] =
    await base.$queryRaw`SELECT pg_current_wal_insert_lsn()::text AS lsn`;
  const summaries = [];
  const inputHash = createHash("sha256");
  let expectedLines = 0;
  let recovery = false;
  for (let s = 0; s < size.stores; s++) await setupStore(s, passwordHash);
  if (process.env.MOCK_SCENARIOS === "1") {
    assert.equal(profile, "pilot");
    const edge = await (
      await import("./mock-edge.mjs")
    ).edges({
      base,
      require,
      inventory,
      sales,
      setTime: (value) => {
        at = value;
      },
      endDay,
    });
    console.log("Edge checks", edge);
    const evidence = await (
      await import("./mock-tenant.mjs")
    ).exercise({ base, container, docker, password, edge, rebuildStatistics });
    mkdirSync("../output/performance", { recursive: true });
    writeFileSync(
      "../output/performance/tenant.json",
      JSON.stringify(evidence, null, 2) + "\n",
    );
    return;
  }
  if (scaled) {
    const { demand } = await import("./mock-demand.mjs");
    for (let s = 0; s < size.stores; s++) {
      const shard = demand(seed, endDay, size, s);
      inputHash.update(JSON.stringify(shard.orders));
      expectedLines += shard.orders.reduce((n, o) => n + o.items.length, 0);
      summaries.push(shard.summary);
      if (!s) {
        await assert.rejects(
          importSmall(base, InventoryDomainService, shard.orders, opening, {
            ...config,
            workers: 1,
            interrupt: true,
          }),
          /fixture interruption/,
        );
        assert.equal(await base.salesOrder.count(), 0);
        assert.equal(await base.stockMovement.count(), 0);
        assert.equal(await base.inventoryStock.count(), 0);
        recovery = true;
      }
      await importSmall(
        base,
        InventoryDomainService,
        shard.orders,
        opening,
        config,
      );
      console.log("Store complete", s + 1, "of", size.stores);
    }
    await base.$executeRawUnsafe("ANALYZE");
  } else if (isBulk)
    await importSmall(base, InventoryDomainService, orders, opening, config);
  else
    for (const [i, o] of orders.entries()) {
      await sell(o);
      if ((i + 1) % 200 === 0) console.log("Orders", i + 1);
    }
  const importMs = Math.round(performance.now() - started);
  const [wal] =
    await base.$queryRaw`SELECT pg_wal_lsn_diff(pg_current_wal_insert_lsn(),${start.lsn}::pg_lsn)::text AS bytes`;
  await rebuildStatistics(base, { apply: true });
  const changes = await rebuildStatistics(base, { apply: false });
  assert.ok(changes.every((row) => Number(row.changedDays) === 0));
  const sql = readFileSync(
    new URL("./mock-audit.sql", import.meta.url),
    "utf8",
  );
  const [result] = await base.$queryRawUnsafe(sql);
  assert.equal(result.orders, size.orders);
  assert.equal(
    result.days,
    scaled
      ? size.days
      : new Set(
          orders.map((o) => new Date(o.instant).toISOString().slice(0, 10)),
        ).size,
  );
  assert.equal(result.stores, size.stores);
  assert.equal(result.branches, size.stores * size.branches);
  assert.equal(
    result.lines,
    scaled ? expectedLines : orders.reduce((n, o) => n + o.items.length, 0),
  );
  assert.equal(result.violations, 0);
  const daily = await base.$queryRaw`
    SELECT s.name AS store, to_char(b.date,'YYYY-MM-DD') AS day,
        round(b.revenue,2)::text AS "netTHB", b."orderCount", b."unitsSold", b."productReturnCount"
    FROM "BusinessStatistic" b JOIN "Store" s ON s.id=b."storeId"
    ORDER BY b.date, s.name`;
  assert.equal(daily.length, result.dailyRows);
  if (!scaled)
    for (const [outcome, key] of Object.entries({
      COMPLETED: "completed",
      DRAFT: "drafts",
      CANCELLED: "cancelled",
      REFUNDED: "refunded",
    })) {
      assert.equal(
        result[key],
        orders.filter((o) => o.outcome === outcome).length,
      );
    }
  assert.equal(result.products, size.products * size.stores);
  assert.equal(result.customers, size.customers * size.stores);
  assert.equal(result.balances, size.stores * size.branches * size.products);
  assert.equal(result.users, estimate(config).rows.users);
  const byStore = await base.$queryRaw`
    WITH sales AS (
      SELECT "storeId",count(*)::int AS orders, sum(round("totalAmount",2)) FILTER(WHERE status='COMPLETED') AS net
      FROM "SalesOrder" GROUP BY 1
    ), stats AS (SELECT "storeId",sum(round(revenue,2)) AS net FROM "BusinessStatistic" GROUP BY 1),
    stock AS (
      SELECT b."storeId",sum(i.quantity) AS qty FROM "InventoryStock" i JOIN "Branch" b ON b.id=i."branchId" GROUP BY 1
    ), ledger AS (
      SELECT b."storeId",sum(CASE WHEN m.type='SALE' THEN -m.quantity ELSE m.quantity END) AS qty
      FROM "StockMovement" m JOIN "Branch" b ON b.id=m."branchId" GROUP BY 1
    )
    SELECT s.name,sales.orders,sales.net::text AS "netTHB",stock.qty::int AS units,
      sales.net=stats.net AND stock.qty=ledger.qty AS valid
    FROM "Store" s JOIN sales ON sales."storeId"=s.id JOIN stats ON stats."storeId"=s.id
    JOIN stock ON stock."storeId"=s.id JOIN ledger ON ledger."storeId"=s.id ORDER BY s.name`;
  assert.equal(byStore.length, size.stores);
  assert.ok(byStore.every((row) => row.valid));
  const report = {
    byStore,
    profile,
    batch,
    workers: config.workers,
    seed,
    endDay,
    ...(scaled ? { summaries, recovery, importMs, walBytes: wal.bytes } : {}),
    planSha256: scaled
      ? inputHash.digest("hex")
      : createHash("sha256").update(JSON.stringify(orders)).digest("hex"),
    ...result,
    elapsedMs: Math.round(performance.now() - started),
  };
  report.ordersPerSecond = Number(
    ((report.orders * 1000) / report.elapsedMs).toFixed(2),
  );
  mkdirSync("../output/performance", { recursive: true });
  writeFileSync(
    isBulk
      ? "../output/performance/mock-" + profile + "-daily.json"
      : "../output/performance/mock-daily.json",
    JSON.stringify(daily, null, 2) + "\n",
  );
  writeFileSync(
    "../output/performance/mock-" + profile + ".json",
    JSON.stringify(report, null, 2) + "\n",
  );
  console.log("Verified", profile, report.orders, report.violations);
  if (scaled)
    await (
      await import("./mock-probes.mjs")
    ).probe({ base, container, docker, profile, report, sql });
}
try {
  await run();
} finally {
  await base.$disconnect();
}
