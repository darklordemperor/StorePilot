// Standalone, single-flight checkout harness. Never load this instrumentation in the API.
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { createRequire } = require("node:module");
const { resolve } = require("node:path");
const { mkdirSync, writeFileSync } = require("node:fs");
const load = createRequire(resolve(__dirname, "../nestbackend/package.json"));
const connectionString = process.env.STOREPILOT_TEST_DATABASE_URL;
const url = new URL(connectionString);
assert(
  connectionString === process.env.DATABASE_URL &&
    url.hostname === "127.0.0.1" &&
    url.pathname === "/pilot_cpr_test" &&
    !url.search,
  "Use only the local pilot_cpr_test database",
);
const mode = process.argv[2] || "baseline";
assert(["baseline", "profile", "locks", "matrix", "scarce", "replay", "recovery"].includes(mode));
Object.assign(process.env, {
  JWT_SECRET: randomUUID(),
  API_ERROR_LOG_FILE: resolve("output/cpr/api-errors.jsonl"),
  REDIS_URL: "",
  THROTTLE_DISABLED: "true",
  OBS_BUSINESS_ENABLED: "false",
  JOB_PROCESSING_ENABLED: "false",
  OUTBOX_ENABLED: "true",
  DB_POOL_MAX: "8",
});
const { Client } = load("pg");
const { Test } = load("@nestjs/testing");
const { AppModule } = load("./dist/src/app.module.js");
const { PrismaService } = load("./dist/src/prisma/prisma.service.js");
const { apiValidation } = load("./dist/src/common/api-validation.js");
const { ApiExceptionFilter } = load(
  "./dist/src/common/filters/api-exception.filter.js",
);
const { RequestBudget } = load("./dist/src/common/scale/resilience.js");
const now = () => performance.now();
const round = (x) => +x.toFixed(3);
function stats(values) {
  const sorted = values.slice().sort((a, b) => a - b);
  const pct = (q) => round(sorted[Math.ceil(q * sorted.length) - 1]);
  return {
    p50: pct(0.5),
    p95: pct(0.95),
    p99: pct(0.99),
    mean: round(values.reduce((a, b) => a + b, 0) / values.length),
  };
}

// Instrument the isolated process at the driver boundary, without retaining SQL or parameters.
let current;
const active = new WeakMap();
const finishProfile =
  mode === "profile"
    ? require("./cpr-profile.cjs")(load, () => current)
    : undefined;
const query = Client.prototype.query;
Client.prototype.query = function (...args) {
  const row = current;
  if (!row) return query.apply(this, args);
  const text = String(args[0].text ?? args[0]).trim();
  const start = now();
  row.sql++;
  if (/^BEGIN/i.test(text)) active.set(this, { start, count: 0, updates: 0 });
  const tx = active.get(this);
  if (tx) tx.count++;
  if (
    /^UPDATE "?(public"\.)?"?InventoryStock"?|^WITH .*UPDATE "InventoryStock"/is.test(
      text,
    )
  ) {
    assert(tx);
    tx.updates++;
  }
  const result = query.apply(this, args);
  if (
    finishProfile &&
    /^INSERT INTO "(?:public"\.")?SalesOrder(?:Item|Payment)?"/i.test(text)
  ) {
    return result.then((value) => {
      row.phases.orderInsertSql =
        (row.phases.orderInsertSql ?? 0) + now() - start;
      return value;
    });
  }
  if (/^COMMIT/i.test(text)) {
    assert(result?.then, "Expected promise-based commit");
    active.delete(this);
    if (tx?.updates)
      return result.then((value) => {
        assert.equal(row.tx, undefined);
        row.tx = now() - tx.start;
        row.txSql = tx.count;
        row.updates = tx.updates;
        return value;
      });
  }
  return result;
};

async function fixture(db) {
  const run = randomUUID();
  const { id: storeId } = await db.store.create({
    data: { name: "CPR-" + run },
  });
  const { id: branchId } = await db.branch.create({
    data: { storeId, name: "Main" },
  });
  const email = run + "@example.invalid",
    password = randomUUID();
  await db.user.create({
    data: {
      storeId,
      branchId,
      email,
      role: "MANAGER",
      passwordHash: await load("bcryptjs").hash(password, 10),
    },
  });
  const products = Array.from({ length: 100 }, (_, i) => ({
    id: randomUUID(),
    storeId,
    name: "Item " + i,
    sku: run + "-" + i,
    price: 5,
    cost: 2,
  }));
  await db.product.createMany({ data: products });
  await db.inventoryStock.createMany({
    data: products.map(({ id: productId }) => ({
      productId,
      branchId,
      quantity: mode === "scarce" ? 2 : 10000,
    })),
  });
  return { storeId, branchId, email, password, ids: products.map((p) => p.id) };
}

async function sample({ checkout, ids }, size) {
  const items = ids
    .slice(0, size)
    .map((productId) => ({ productId, quantity: 1 }));
  const rows = [];
  for (let i = -3; i < 50; i++) {
    const row = { sql: 0, updates: 0, phases: {} };
    current = row;
    const start = now();
    const sale = await checkout(items);
    row.http = now() - start;
    current = undefined;
    assert.equal(sale.items.length, size);
    assert.equal(Number(sale.totalAmount), size * 5);
    assert(row.tx > 0 && row.tx <= row.http && row.sql > 0);
    finishProfile?.(row);
    if (i >= 0) rows.push(row);
  }
  const summarize = (field) => stats(rows.map((r) => r[field]));
  return {
    size,
    samples: rows.length,
    httpMs: summarize("http"),
    transactionMs: summarize("tx"),
    statements: summarize("sql"),
    transactionStatements: summarize("txSql"),
    balanceUpdates: summarize("updates"),
    phases: Object.fromEntries(
      Object.keys(rows[0].phases).map((k) => [
        k,
        stats(rows.map((r) => r.phases[k])),
      ]),
    ),
  };
}

async function main() {
  const app = (
    await Test.createTestingModule({ imports: [AppModule] }).compile()
  ).createNestApplication({ logger: false });
  const db = app.get(PrismaService);
  app.setGlobalPrefix("api");
  app.useGlobalPipes(apiValidation);
  app.useGlobalFilters(new ApiExceptionFilter());
  app.useGlobalGuards(new RequestBudget(db.poolLimit));
  try {
    await app.listen(0, "127.0.0.1");
    const root = (await app.getUrl()) + "/api/";
    const { storeId, branchId, email, password, ids } = await fixture(db);
    const post = (route, body, token) =>
      fetch(root + route, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(token && { Authorization: "Bearer " + token }),
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(15000),
      });
    const login = await post("auth/login", { email, password });
    assert.equal(login.status, 201);
    const { accessToken } = await login.json();
    assert(accessToken);
    const send = async (body, token = accessToken) => {
      const response = await post("sales-orders", body, token);
      const sale = await response.json();
      return { status: response.status, sale };
    };
    const intent = (productId = ids[0]) => ({
      storeId,
      branchId,
      orderNumber: randomUUID(),
      idempotencyKey: randomUUID(),
      items: [{ productId, quantity: 1 }],
      payments: [{ method: "CASH", amount: 5 }],
    });
    const context = {
      db,
      ids,
      branchId,
      storeId,
      send,
      intent,
      post,
      password,
      load,
      Client,
    };
    if (mode === "scarce") return await require("./cpr-scarce.cjs")(context);
    if (mode === "replay") return await require("./cpr-replay.cjs")(context);
    if (mode === "recovery") return await require("./cpr-recovery.cjs")(context);
    const expected = new Map(ids.map((id) => [id, 0]));
    const orders = new Set();
    let lines = 0;
    const checkout = async (items, status = 201) => {
      const response = await post(
        "sales-orders",
        {
          storeId,
          branchId,
          orderNumber: randomUUID(),
          idempotencyKey: randomUUID(),
          items,
          payments: [
            {
              method: "CASH",
              amount: 5 * items.reduce((n, i) => n + i.quantity, 0),
            },
          ],
        },
        accessToken,
      );
      const sale = await response.json();
      assert.equal(
        response.status,
        status,
        "Unexpected checkout status " +
          response.status +
          " " +
          (sale.code ?? ""),
      );
      if (status === 201) {
        assert(sale.id && !orders.has(sale.id));
        orders.add(sale.id);
        for (const item of items)
          expected.set(
            item.productId,
            expected.get(item.productId) + item.quantity,
          );
        lines += items.length;
      }
      return sale;
    };
    const ctx = {
      db,
      checkout,
      ids,
      branchId,
      storeId,
      Client,
      connectionString,
    };
    const results = [];
    if (mode === "matrix")
      results.push(await require("./cpr-scenarios.cjs")(ctx));
    else if (mode === "locks")
      results.push(await require("./cpr-locks.cjs")(ctx));
    else
      for (const size of [1, 10, 50, 100])
        results.push(await sample(ctx, size));
    const balances = await db.inventoryStock.findMany({ where: { branchId } });
    assert.equal(balances.length, ids.length);
    for (const b of balances)
      assert.equal(b.quantity, 10000 - expected.get(b.productId));
    assert.equal(
      await db.salesOrder.count({ where: { storeId } }),
      orders.size,
    );
    assert.equal(
      await db.salesOrderItem.count({ where: { salesOrder: { storeId } } }),
      lines,
    );
    assert.equal(
      await db.salesOrderPayment.count({ where: { salesOrder: { storeId } } }),
      orders.size,
    );
    const movements = await db.stockMovement.groupBy({
      by: ["productId"],
      where: { branchId, type: "SALE" },
      _sum: { quantity: true },
      _count: true,
    });
    assert.equal(
      movements.reduce((n, r) => n + r._count, 0),
      lines,
    );
    for (const [id, units] of expected)
      assert.equal(
        movements.find((m) => m.productId === id)?._sum.quantity ?? 0,
        units,
      );
    const topFive = finishProfile
      ? Object.entries(results.at(-1).phases)
          .sort((a, b) => b[1].mean - a[1].mean)
          .slice(0, 5)
      : undefined;
    const report = {
      mode,
      topFive,
      results,
      reconciled: { orders: orders.size, lines, balances: balances.length },
    };
    mkdirSync("output/cpr", { recursive: true });
    writeFileSync(
      "output/cpr/" + mode + ".json",
      JSON.stringify(report, null, 2) + "\n",
    );
    console.log(JSON.stringify(report));
  } finally {
    await app.close();
  }
}
main().catch((err) => {
  console.error(
    err.name,
    err.code,
    err.message.slice(0, 180),
    err.stack
      ?.split("\n")
      .filter((l) => l.includes("cpr-"))
      .slice(-3),
  );
  process.exitCode = 1;
});
