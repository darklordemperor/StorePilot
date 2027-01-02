import { buyerMix, direction, percentage, plotPoints, recentDates, reportUrl, validReport } from "../lib/trend-visuals.ts";
import { shareRefresh } from "../lib/session-recovery.ts";

for (const size of [10, 50, 100]) {
  test(`share one refresh across ${size} callers, then release on success or error`, async () => {
    let calls = 0;
    const refresh = shareRefresh(async () => {
      calls++;
      if (calls === 2) throw new Error("offline");
      return calls;
    });
    const batch = () => Array.from({ length: size }, () => refresh());
    assert.deepEqual(await Promise.all(batch()), Array(size).fill(1));
    assert.equal(calls, 1);
    const failures = await Promise.allSettled(batch());
    assert(failures.every(result => result.status === "rejected"));
    assert.equal(calls, 2);
    assert.equal(await refresh(), 3);
  });
}

import { strict as assert } from "node:assert";
import { test } from "node:test";
import { contractOptions } from "../lib/api/contract-options.ts";

test("contract URL preserves scope, escaping, zero and false", () => {
  assert.deepEqual(contractOptions("/products/{id}", "get", {
    path: { id: "a/b?" },
    query: { search: "  tea & milk ", offset: 0, archived: false, empty: undefined },
  }), { url: "/products/a%2Fb%3F?search=tea+%26+milk&offset=0&archived=false", method: "GET", body: undefined });
  assert.throws(() => contractOptions("/items/{id}", "get", {}), /Invalid path/);
});

test("contract POST serializes the catalog input once", () => {
  const body = { storeId: "example", rows: [{ name: "กาแฟ", sku: "A", price: 30 }], dryRun: false };
  assert.deepEqual(contractOptions("/products/import", "post", { body }),
    { url: "/products/import", method: "POST", body: JSON.stringify(body) });
});
import { clearResourceCache, notifyResourceMutation, readResource } from "../lib/resource-cache.ts";
import { maxOrderQuantity, priceOrderLines } from "../app/dashboard/sales-orders/order-line-data.ts";
import { downloadCsv, encodeCsv } from "../lib/csv.ts";
import {
  activeBranchCount,
  formatCurrency,
  formatDateTime,
  movementQuantity,
  setActiveStoreFormatting,
  totalSales,
} from "../lib/dashboard-data.ts";
import { salesOrderStatusLabels, translations } from "../lib/i18n.ts";
import { canAdminUsers, canCreateSales, canDeleteOwnerOnly, canManage } from "../lib/roles.ts";

test("buyer shares exclude guests even for an all-guest or empty period", () => {
  for (const guests of [0, 10]) {
    const period = { newBuyers: 0, returningBuyers: 0, guestOrders: guests };
    assert.deepEqual(buyerMix(period.newBuyers, period.returningBuyers), { total: 0, fresh: 0, returning: 0 });
  }
  assert.deepEqual(buyerMix(5, 0), { total: 5, fresh: 100, returning: 0 });
  assert.deepEqual(buyerMix(1, 2), { total: 3, fresh: 33.3, returning: 66.7 });
});

test("report history revalidates stores on session changes and rejects malformed ranges", () => {
  const url = reportUrl({ startDate: "2024-02-29", endDate: "2024-03-01", storeId: "a", customerId: "private" }, "refunds");
  assert(!url.includes("private"));
  const check = (value, stores = ["a"]) => validReport(new URLSearchParams(value), stores, "2025-01-01");
  assert(check(url));
  assert(!check(url, ["b"]));
  for (const invalid of [url + "&metric=orders", url.replace("refunds", "email"), url.replace("02-29", "02-30"), url.replace("03-01", "01-31"), "startDate=2024-01-01", url.replace("2024-03", "2030-03")]) {
    assert(!check(invalid));
  }
});

test("inclusive presets cross leap days and calendar years", () => {
  assert.equal(recentDates("2024-03-06", 7).startDate, "2024-02-29");
  assert.equal(recentDates("2025-01-01", 30).startDate, "2024-12-03");
  assert.equal(recentDates("2025-03-31", 90).startDate, "2025-01-01");
});

test("trend labels and bar scales handle declines, ties and missing baselines", () => {
  assert.deepEqual(["0.00", "-2.10", "0.01"].map(direction), ["trendFlat", "trendDown", "trendUp"]);
  assert.deepEqual([0, 25, 50, 50].map(n => percentage(n, 50)), [0, 50, 100, 100]);
  assert.equal(percentage(0, 0), 0);
});

test("daily chart centers a single date and covers 90 empty days without invalid points", () => {
  assert.deepEqual(plotPoints([5]), [{ x: 50, y: 0 }]);
  const empty = plotPoints(Array(90).fill(0));
  assert(empty.every(p => p.y === 100 && Number.isFinite(p.x)));
  assert.equal(empty.at(-1).x, 100);
  assert.deepEqual(plotPoints([0, 2, 4])[1], { x: 50, y: 50 });
});

test("encodes Thai CSV text, preserves delimiters and neutralizes spreadsheet formulas", () => {
  const csv = encodeCsv([["สินค้า", "ยอดคืนเงิน"], ['Coffee, "iced"', "12.50"], [" =SUM(1)", 3]]);
  assert.equal(csv, '\uFEFF"สินค้า","ยอดคืนเงิน"\r\n"Coffee, ""iced""","12.50"\r\n"\' =SUM(1)",3');
});

test("shares an in-flight read, isolates sessions, and fetches again when data expires", async (context) => {
  clearResourceCache();
  let time = 100;
  context.mock.method(Date, "now", () => time);
  let requests = 0;
  const load = async () => ++requests;
  const first = readResource("owner", "/sales-orders?limit=21", load);
  const concurrent = readResource("owner", "/sales-orders?limit=21", load);
  assert.strictEqual(first, concurrent);
  assert.equal(await first, 1);
  assert.equal(await readResource("owner", "/sales-orders?limit=21", load), 1);
  assert.equal(await readResource("staff", "/sales-orders?limit=21", load), 2);
  time += 30_000;
  assert.equal(await readResource("owner", "/sales-orders?limit=21", load), 3);
});

test("sale creation, status changes and refunds evict every sales trend window", async () => {
  clearResourceCache();
  let count = 0;
  const load = async () => ++count;
  const read = () => Promise.all(["a", "b"].map(store => readResource("owner", "/statistics/sales-trends?storeId=" + store, load)));
  assert.deepEqual(await read(), [1, 2]);
  notifyResourceMutation("/sales-orders-export");
  assert.deepEqual(await read(), [1, 2]);
  for (const path of ["/sales-orders", "/sales-orders/1", "/sales-orders/1/refunds"]) {
    notifyResourceMutation(path);
    const expected = [count + 1, count + 2];
    assert.deepEqual(await read(), expected);
  }
});

test("invalidates matching paths without resurrecting earlier requests or caching errors", async () => {
  clearResourceCache();
  let completeOld;
  const first = readResource("owner", "/sales-orders?limit=21", () => new Promise((resolve) => { completeOld = resolve; }));
  await readResource("owner", "/branches", async () => "retained");
  clearResourceCache("/sales-orders");
  assert.equal(await readResource("owner", "/sales-orders?limit=21", async () => "new"), "new");
  completeOld("old");
  assert.equal(await first, "old");
  assert.equal(await readResource("owner", "/sales-orders?limit=21", async () => "unexpected"), "new");
  assert.equal(await readResource("owner", "/branches", async () => "unexpected"), "retained");
  await assert.rejects(readResource("owner", "/inventory-stock", async () => { throw new Error("offline"); }), /offline/);
  assert.equal(await readResource("owner", "/inventory-stock", async () => "recovered"), "recovered");
});

test("prices current and saved items and checks quantities and stock correctly", () => {
  const stocked = (quantity) => new Map([["coffee", { id: "coffee", price: "4.35", quantity }]]);
  const saved = { key: "saved", productId: "coffee", quantity: "3", savedItem: { id: "saved", unitPrice: "2.10" } };
  const fresh = { key: "new", productId: "coffee", quantity: "3" };
  const [old, current] = priceOrderLines([saved, fresh], stocked(2), true);
  assert.equal(old.cents, 630);
  assert.equal(current.cents, 1305);
  assert(current.insufficient);
  assert.equal(priceOrderLines([fresh], stocked(0), false)[0].insufficient, false);
  // Without a branch the stock is unknown, and a product that is gone has no price.
  assert.equal(priceOrderLines([fresh], stocked(null), true)[0].available, undefined);
  assert.equal(priceOrderLines([fresh], new Map())[0].valid, false);
  for (const quantity of ["", "0", "2.5", "-1", String(maxOrderQuantity + 1)]) {
    const [invalid] = priceOrderLines([{ ...fresh, quantity }], stocked(9));
    assert.equal(invalid.valid, false);
    assert.equal(invalid.cents, 0);
  }
});

test("downloadCsv triggers an anchor download and revokes the object URL", () => {
  let clicked = false;
  let removed = false;
  let revoked = "";
  const link = { href: "", download: "", click: () => { clicked = true; }, remove: () => { removed = true; } };
  const origDocument = globalThis.document;
  const origWindow = globalThis.window;
  const origCreate = URL.createObjectURL;
  const origRevoke = URL.revokeObjectURL;

  try {
    URL.createObjectURL = () => "blob:test-csv";
    URL.revokeObjectURL = (url) => { revoked = url; };
    globalThis.document = { createElement: () => link, body: { append: () => {} } };
    globalThis.window = { setTimeout: (fn) => { fn(); return 0; } };

    downloadCsv("export.csv", [["A", 1]]);
    assert.equal(link.href, "blob:test-csv");
    assert.equal(link.download, "export.csv");
    assert.equal(clicked, true);
    assert.equal(removed, true);
    assert.equal(revoked, "blob:test-csv");
  } finally {
    URL.createObjectURL = origCreate;
    URL.revokeObjectURL = origRevoke;
    globalThis.document = origDocument;
    globalThis.window = origWindow;
  }
});

test("dashboard-data formats active store currency/timezone and aggregates metrics safely", () => {
  setActiveStoreFormatting({ currency: " thb ", timezone: "Asia/Bangkok" });
  assert(formatCurrency(125.5).includes("125.50"));
  assert(formatCurrency("not-a-number").includes("0.00"));
  assert(formatCurrency(10, "INVALID_CODE").includes("$10.00"));
  assert(formatDateTime("2026-12-07T01:00:00Z").length > 0);
  assert(formatDateTime("2026-12-07T01:00:00Z", "Invalid/Zone").length > 0);
  setActiveStoreFormatting({});

  assert.equal(
    activeBranchCount([], [{ id: "b1", archivedAt: null }, { id: "b2", archivedAt: "2026-01-01" }]),
    1,
  );
  assert.equal(
    activeBranchCount([{ id: "s1", branches: [{ id: "b1", archivedAt: null }] }], []),
    1,
  );
  assert.equal(totalSales([{ totalAmount: "100.50" }, { totalAmount: 49.5 }]), 150);

  assert.equal(movementQuantity({ type: "ADJUSTMENT", quantity: 7 }), "=7");
  assert.equal(movementQuantity({ type: "IN", quantity: 5 }), "+5");
  assert.equal(movementQuantity({ type: "RETURN", quantity: 2 }), "+2");
  assert.equal(movementQuantity({ type: "SALE", quantity: 3 }), "-3");
});

test("RBAC role helpers enforce OWNER, MANAGER, and STAFF permissions", () => {
  assert.equal(canManage("OWNER"), true);
  assert.equal(canManage("MANAGER"), true);
  assert.equal(canManage("STAFF"), false);
  assert.equal(canManage(undefined), false);

  assert.equal(canDeleteOwnerOnly("OWNER"), true);
  assert.equal(canDeleteOwnerOnly("MANAGER"), false);
  assert.equal(canAdminUsers("OWNER"), true);
  assert.equal(canAdminUsers("STAFF"), false);

  assert.equal(canCreateSales("OWNER"), true);
  assert.equal(canCreateSales("MANAGER"), true);
  assert.equal(canCreateSales("STAFF"), true);
  assert.equal(canCreateSales(undefined), false);
});

test("i18n maintains full th/en translation key parity and order status labels", () => {
  const enKeys = Object.keys(translations.en).sort();
  const thKeys = Object.keys(translations.th).sort();
  assert.deepEqual(thKeys, enKeys);
  for (const key of enKeys) {
    assert.ok(translations.en[key].trim().length > 0, `Empty en key: ${key}`);
    assert.ok(translations.th[key].trim().length > 0, `Empty th key: ${key}`);
  }
  assert.equal(salesOrderStatusLabels.COMPLETED, "completed");
});

test("resource lifetimes and tenant boundaries under repeated reads", async (context) => {
  clearResourceCache();
  let now = 0;
  context.mock.method(Date, "now", () => now);
  let reads = 0;
  const read = (path, token = "owner") => readResource(token, path, async () => ++reads);
  for (let i = 0; i < 10; i++) {
    now = i * 31000;
    await read("/stores");
    await read("/categories?storeId=one");
  }
  assert.equal(reads, 2);
  assert.equal(await read("/categories?storeId=two"), 3);
  assert.equal(await read("/categories?storeId=one", "staff"), 4);
  assert.equal(await read("/statistics?branchId=b1"), 5);
  assert.equal(await read("/statistics?branchId=b2"), 6);
  assert.equal(await read("/products?search=tea"), 7);
  assert.equal(await read("/products?search=coffee"), 8);
  now += 15000;
  assert.equal(await read("/statistics?branchId=b1"), 9);
  assert.equal(await read("/products?search=tea"), 7);
  now += 15000;
  assert.equal(await read("/products?search=tea"), 10);
  assert.equal(await read("/stores"), 11);
});

test("cached formatters follow the active store after switching back", () => {
  const format = (currency, timezone) => {
    setActiveStoreFormatting({ currency, timezone });
    return [formatCurrency(42), formatDateTime("2026-12-07T22:00:00Z")];
  };
  try {
    const thai = format("THB", "Asia/Bangkok");
    const us = format("USD", "UTC");
    assert.notEqual(thai[0], us[0]);
    assert.notEqual(thai[1], us[1]);
    assert.deepEqual(format("THB", "Asia/Bangkok"), thai);
  } finally {
    setActiveStoreFormatting({});
  }
});

test("line extensions round after multiplying the four-place price", () => {
  const rows = priceOrderLines([{productId:"x", quantity:"1"}, {productId:"x", quantity:"3"}], new Map([["x", {price:"1.0050"}]]));
  assert.deepEqual(rows.map(row=>row.cents), [101, 302]);
});

test("a write drops stale lists and reports but preserves unrelated reads until logout", async () => {
  clearResourceCache();
  const read = (path, value = 'new') => readResource('a', path, async () => value);
  const pending = read('/products?store=1', 'late');
  await read('/finance/report', 'old');
  await read('/users', 'kept');
  notifyResourceMutation('/stock-movements/1');
  assert.equal(await pending, 'late');
  assert.equal(await read('/products?store=1'), 'new');
  assert.equal(await read('/finance/report'), 'new');
  assert.equal(await read('/users'), 'kept');
  assert.equal(await readResource('b', '/users', async () => 'other'), 'other');
  clearResourceCache();
  assert.equal(await read('/users'), 'new');
});

import { readdirSync } from 'node:fs';
import { preferredLanguage } from '../lib/i18n.ts';

test('locale domains own distinct paired keys, including localized cash CSV headings', async () => {
  const directory = new URL('../lib/locales/', import.meta.url);
  const seen = new Set();
  for (const file of readdirSync(directory).filter(name => name.endsWith('.ts'))) {
    const domain = await import(new URL(file, directory));
    assert.deepEqual(Object.keys(domain.en).sort(), Object.keys(domain.th).sort());
    for (const key of Object.keys(domain.en)) {
      assert.ok(!seen.has(key), 'duplicate translation ' + key);
      seen.add(key);
      for (const lang of ['en', 'th']) assert.equal(translations[lang][key], domain[lang][key]);
    }
  }
  assert.equal(seen.size, Object.keys(translations.en).length);
  assert.equal(translations.th.shiftOpenedAt, 'เวลาเปิดกะ');
  assert.equal(translations.en.shiftClosedAt, 'Closed At');
  assert.equal(preferredLanguage('en'), 'en');
  for (const value of [null, 'th', 'unknown']) assert.equal(preferredLanguage(value), 'th');
});

test("typed consumers preserve cookies, bearer cache, fresh history and error references", async (t) => {
  const { authApi } = await import("../lib/api/auth.ts");
  const { catalogApi } = await import("../lib/api/catalog.ts");
  const { salesApi } = await import("../lib/api/sales.ts");
  const calls = [];
  const summary = { completedTotal: "12.50", completedCount: 1, draftCount: 0 };
  const replies = [
    Response.json({ confirmationRequired: true }),
    Response.json({}),
    Response.json(summary),
    Response.json([]),
    Response.json([]),
    Response.json({ code: "INVALID", message: ["bad", "row"], path: "/products/import" },
      { status: 400, headers: { "X-Error-Id": "ref" } }),
  ];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    calls.push({ url, init });
    return replies.shift();
  });
  const input = { email: "demo@example.invalid", password: "fixture" };
  assert.deepEqual(await authApi.register(input), { confirmationRequired: true });
  await assert.rejects(authApi.login(input), /Invalid authentication response/);
  assert.equal(calls[0].init.credentials, "include");
  assert.equal(calls[1].init.body, JSON.stringify(input));
  assert.deepEqual(await salesApi.salesOrderSummary("scope"), summary);
  assert.deepEqual(await salesApi.salesOrderSummary("scope"), summary);
  assert.equal(calls.length, 3);
  assert.equal(calls[2].init.headers.get("Authorization"), "Bearer scope");
  for (let i = 0; i < 2; i++) assert.deepEqual(await catalogApi.productPriceHistory("scope", "a/b"), []);
  assert.ok(calls[4].url.endsWith("/products/a%2Fb/price-history"));
  const batch = { storeId: "demo", rows: [], dryRun: true };
  await assert.rejects(catalogApi.importProducts("scope", batch),
    { code: "INVALID", message: "bad, row", reference: "ref" });
  assert.equal(calls[5].init.method, "POST");
  assert.equal(calls[5].init.body, JSON.stringify(batch));
  clearResourceCache();
});

test("HTTP failures use translated messages without echoing private details", async () => {
  const { ensureSuccess, apiMessageKey } = await import("../lib/api-error.ts");
  for (const [status, key] of [[400,"apiInvalid"],[401,"apiSignIn"],[403,"apiDenied"],
    [409,"apiConflict"],[422,"apiInvalid"],[429,"apiBusy"],[503,"apiUnknown"]]) {
    const response = Response.json({ code: "TEST", statusCode: status, path: "/orders?secret",
      timestamp: "2024-02-29T00:00:00Z", message: ["internal detail"] },
      { status, headers: { "X-Error-Id": "trace" } });
    await assert.rejects(ensureSuccess(response), error => {
      assert.equal(error.reference, "trace");
      assert.equal(error.path, "/orders");
      assert.equal(apiMessageKey(error), key);
      if (status === 503) assert.equal(error.message, "Request failed");
      for (const language of ["th", "en"]) {
        assert.ok(translations[language][key]);
        assert.doesNotMatch(translations[language][key], /internal detail/);
      }
      return true;
    });
  }
});

test("generated list adapters send only selected filters and retain zero offset", async (t) => {
  const { salesApi } = await import("../lib/api/sales.ts");
  const { catalogApi } = await import("../lib/api/catalog.ts");
  const urls = [];
  t.mock.method(globalThis, "fetch", async url => {
    urls.push(url);
    return Response.json([]);
  });
  assert.deepEqual(await salesApi.salesOrders("lists", { status: "DRAFT", offset: 0, search: "   " }), []);
  assert.deepEqual(await catalogApi.products("lists", { search: " A+B & C ", view: "current", cursor: undefined }), []);
  assert.ok(urls[0].endsWith("/sales-orders?status=DRAFT&offset=0"));
  assert.ok(urls[1].endsWith("/products?search=A%2BB+%26+C&view=current"));
  clearResourceCache();
});

test("invalid identity, checkout and stock never leak data or poison the read cache", async (t) => {
  const { authApi } = await import("../lib/api/auth.ts");
  const { stockApi } = await import("../lib/api/stock.ts");
  const { salesApi } = await import("../lib/api/sales.ts");
  const { validateLevels, validateCheckout } = await import("../lib/api/validate-response.ts");
  const createdAt = "2024-02-29T00:00:00.000Z";
  const row = { id: "i", updatedAt: createdAt, productId: "p", branchId: "b", quantity: 0,
    product: { id: "p" }, branch: { id: "b" } };
  const sale = { id: "s", orderNumber: "1", storeId: "store", branchId: "b", createdAt,
    customerId: null, userId: null, status: "COMPLETED", totalAmount: "1.25", refundedAmount: "0",
    items: [{ id: "i", productId: "p", quantity: 1, refundedQuantity: 0, unitPrice: "1.25", lineTotal: "1.25" }] };
  const responses = [{ id: "private" }, { ...sale, totalAmount: "private" },
    [{ ...row, quantity: -1, id: "private" }], [row], { items: [{}], hasMore: false }, { items: [], hasMore: false }];
  let calls = 0;
  t.mock.method(globalThis, "fetch", async () => Response.json(responses[calls++]));
  const safe = (error) => error instanceof TypeError && !error.message.includes("private");
  await assert.rejects(authApi.me("check"), safe);
  await assert.rejects(salesApi.createSalesOrder("check", {}), safe);
  await assert.rejects(stockApi.inventory("check"), safe);
  assert.deepEqual(await stockApi.inventory("check"), [row]);
  assert.deepEqual(await stockApi.inventory("check"), [row]);
  await assert.rejects(stockApi.stockLevels("check"), safe);
  assert.deepEqual(await stockApi.stockLevels("check"), { items: [], hasMore: false });
  assert.equal(calls, 6);
  validateCheckout(sale);
  assert.throws(() => validateCheckout({ ...sale, items: [null] }), safe);
  assert.throws(() => validateLevels({ items: [], hasMore: 1 }), safe);
  clearResourceCache();
});
