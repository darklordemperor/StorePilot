import { demand, exposure, backtest, exceptions, priority, planningRows } from "../lib/supply-insights.ts";
import { strict as assert } from "node:assert";
import { test } from "node:test";
import {
  clampCropBoxCenter,
  computeSquareCropFromStage,
  fitImageToStage,
} from "../lib/avatar-crop.ts";
import { encodeCode39 } from "../lib/barcode.ts";
import { contentSecurityPolicy } from "../lib/content-security-policy.ts";
import { createClientReference } from "../lib/client-reference.ts";
import { calculateOrderTotals, estimateDraftTotals, maxPointsFor } from "../lib/draft-totals.ts";
import { downloadCsv, encodeCsv, resetCsvDownloadCooldown } from "../lib/csv.ts";
import { formatIsoDateTimeInTimeZone, formatYmdInTimeZone } from "../lib/dashboard-data.ts";
import { invalidationPathsForMutation, mutationGroup, invalidationPathsForLiveEvent } from "../lib/live-events.ts";
import {
  detectPlatformOs,
  formatPrimaryShortcut,
  formatShortcutHint,
} from "../lib/platform-shortcut.ts";
import { estimateRefundCents } from "../lib/refund-estimate.ts";
import { clearResourceCache, readResource } from "../lib/resource-cache.ts";

const uuidV4Pattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

test("createClientReference returns a valid UUID v4 via randomUUID and getRandomValues fallback", () => {
  const direct = createClientReference();
  assert.match(direct, uuidV4Pattern);

  const original = crypto.randomUUID;
  Object.defineProperty(crypto, "randomUUID", { value: undefined, configurable: true });
  try {
    const fallback = createClientReference();
    assert.match(fallback, uuidV4Pattern);
    assert.notEqual(fallback, direct);
  } finally {
    Object.defineProperty(crypto, "randomUUID", { value: original, configurable: true });
  }
});

test("encodeCsv neutralizes full-width and control-character formula prefixes", () => {
  const csv = encodeCsv([
    ["+1+1", "-2+3", "@SUM(A1)", "\tcmd", "\r\n=1", "＝1+1", "＋2", "＠3", "－4", "plain"],
  ]);
  assert.equal(
    csv,
    '\uFEFF"\'+1+1","\'-2+3","\'@SUM(A1)","\'\tcmd","\'\r\n=1","\'＝1+1","\'＋2","\'＠3","\'－4","plain"',
  );
});

test("downloadCsv throttles rapid repeat clicks (e.g. 1000 bot clicks -> 1 download)", () => {
  resetCsvDownloadCooldown();
  let clickCount = 0;
  const origCreate = URL.createObjectURL;
  const origRevoke = URL.revokeObjectURL;
  const origDoc = globalThis.document;
  const origWin = globalThis.window;

  URL.createObjectURL = () => "blob:mock-csv";
  URL.revokeObjectURL = () => {};
  globalThis.document = {
    createElement: () => ({
      href: "",
      download: "",
      click: () => { clickCount += 1; },
      remove: () => {},
    }),
    body: { append: () => {} },
  };
  globalThis.window = { setTimeout: () => 0 };

  try {
    let triggered = 0;
    for (let i = 0; i < 1000; i += 1) {
      if (downloadCsv("storepilot-spam-test.csv", [["A"], ["1"]])) {
        triggered += 1;
      }
    }
    assert.equal(triggered, 1);
    assert.equal(clickCount, 1);
    // The same file name with other rows, such as after changing a filter.
    assert.equal(downloadCsv("storepilot-spam-test.csv", [["A"], ["2"]]), true);
    assert.equal(clickCount, 2);
  } finally {
    URL.createObjectURL = origCreate;
    URL.revokeObjectURL = origRevoke;
    globalThis.document = origDoc;
    globalThis.window = origWin;
    resetCsvDownloadCooldown();
  }
});

test("calculateOrderTotals takes the discount, promo code and points off before tax", () => {
  const sale = { subtotal: 200, manualDiscount: 20, promoDiscount: 20, points: 5, pointValue: 1, taxRate: 7, taxInclusive: false };
  assert.deepEqual(calculateOrderTotals(sale), { subtotal: 200, discountAmount: 45, taxAmount: 10.85, totalAmount: 165.85 });
  assert.equal(calculateOrderTotals({ ...sale, points: 500 }).totalAmount, 0);
  // Prices that contain the tax: it is a part of the total.
  assert.deepEqual(calculateOrderTotals({ ...sale, taxInclusive: true }), { subtotal: 200, discountAmount: 45, taxAmount: 10.14, totalAmount: 155 });
  assert.equal(maxPointsFor(10.3, 0.1, 0.2, 1), 10);
  assert.equal(maxPointsFor(5, 3, 4, 1), 0);
  assert.equal(maxPointsFor(1.1, 0.2, 0, 0.1), 9);
  assert.equal(calculateOrderTotals({ ...sale, pointValue: 2 }).discountAmount, 50);
  assert.equal(estimateDraftTotals({ pointsRedeemed: 10, pointValue: "0.25", discountAmount: 2.5 }, 1.6).totalAmount, 0.1);
  // A smaller draft keeps only the points it can use.
  assert.equal(estimateDraftTotals({ pointsRedeemed: 5, discountAmount: 5 }, 3.5).totalAmount, 0.5);
});

test("estimateDraftTotals matches how the API prices an edited draft", () => {
  const draft = { manualDiscount: "20", discountAmount: "35", pointsRedeemed: 5, taxRate: "7", promoCode: { type: "PERCENTAGE", value: "10", minOrderAmount: "50" } };
  assert.deepEqual(estimateDraftTotals(draft, 200), { subtotal: 200, discountAmount: 45, taxAmount: 10.85, totalAmount: 165.85 });
  assert.equal(estimateDraftTotals({ ...draft, taxInclusive: true }, 200).totalAmount, 155);
  // Below the promo's minimum, only the manual discount and points are left.
  assert.equal(estimateDraftTotals(draft, 40).discountAmount, 25);
  assert.equal(estimateDraftTotals({ ...draft, promoCode: null }, 200).discountAmount, 35);
  assert.equal(estimateDraftTotals(draft, 10).totalAmount, 0);
});

test("resource-cache evicts oldest entries past capacity and matches sub-paths strictly", async () => {
  clearResourceCache();
  let loads = 0;
  for (let i = 0; i < 151; i += 1) {
    await readResource("owner", `/items/${i}`, async () => {
      loads += 1;
      return i;
    });
  }
  assert.equal(loads, 151);

  // Entry /items/0 was evicted when /items/150 was inserted.
  assert.equal(await readResource("owner", "/items/0", async () => 999), 999);
  // Entry /items/150 is still cached.
  assert.equal(await readResource("owner", "/items/150", async () => 888), 150);

  clearResourceCache();
  await readResource("owner", "/products", async () => "list");
  await readResource("owner", "/products/123", async () => "detail");
  await readResource("owner", "/products-archive", async () => "other");

  clearResourceCache("/products");
  assert.equal(await readResource("owner", "/products", async () => "fresh-list"), "fresh-list");
  assert.equal(await readResource("owner", "/products/123", async () => "fresh-detail"), "fresh-detail");
  assert.equal(await readResource("owner", "/products-archive", async () => "should-not-load"), "other");
});

test("encodeCode39 builds scannable Code 39 bars and strips unsupported characters", () => {
  const result = encodeCode39(" so-1001# ");
  assert.equal(result.text, "SO-1001");
  // * + 7 chars + * = 9 symbols * 5 bars per symbol = 45 bars
  assert.equal(result.rects.length, 45);
  assert.ok(result.width > 100);
  assert.deepEqual(encodeCode39("   "), { rects: [], width: 0, text: "" });
});

test("formatYmdInTimeZone and formatIsoDateTimeInTimeZone format dates in store timezone with fallback", () => {
  assert.equal(formatYmdInTimeZone("2026-06-14T18:30:00.000Z", "Asia/Bangkok"), "2026-06-15");
  assert.equal(formatYmdInTimeZone("2026-06-14T18:30:00.000Z", "America/New_York"), "2026-06-14");
  assert.equal(formatYmdInTimeZone("2026-06-14T18:30:00.000Z", "Bad/Zone"), "2026-06-14");
  assert.equal(
    formatIsoDateTimeInTimeZone("2026-06-14T18:30:05.000Z", "Asia/Bangkok"),
    "2026-06-15 01:30:05",
  );
  assert.equal(
    formatIsoDateTimeInTimeZone("2026-06-14T18:30:05.000Z", "Bad/Zone"),
    "2026-06-14 18:30:05",
  );
});

test("invalidationPathsForLiveEvent maps SSE event types to resource cache prefixes", () => {
  assert.ok(invalidationPathsForLiveEvent("SALE_COMPLETED").includes("/sales-orders"));
  assert.ok(invalidationPathsForLiveEvent("CASH_SHIFT_CLOSED").includes("/cash-shifts"));
  assert.ok(invalidationPathsForLiveEvent("LOW_STOCK").includes("/inventory-stock"));
  assert.ok(invalidationPathsForLiveEvent("TRANSFER_APPROVED").includes("/stock-transfers"));
  assert.deepEqual(invalidationPathsForLiveEvent("HEARTBEAT"), []);
});

test("detectPlatformOs and shortcut formatters adapt for macOS, Windows, and Linux", () => {
  assert.equal(detectPlatformOs("macOS", "MacIntel", "Mozilla/5.0"), "macos");
  assert.equal(detectPlatformOs(undefined, "MacIntel", "Mozilla/5.0"), "macos");
  assert.equal(detectPlatformOs("Windows", "Win32", "Mozilla/5.0"), "windows");
  assert.equal(detectPlatformOs("Linux", "Linux x86_64", "Mozilla/5.0"), "linux");
  assert.equal(detectPlatformOs(undefined, undefined, "Mozilla/5.0 (X11; Ubuntu; Linux x86_64)"), "linux");
  assert.equal(detectPlatformOs(undefined, undefined, undefined), "unknown");

  assert.equal(formatPrimaryShortcut("K", "macos"), "⌘K");
  assert.equal(formatPrimaryShortcut("K", "windows"), "Ctrl+K");
  assert.equal(formatPrimaryShortcut("K", "linux"), "Ctrl+K");
  assert.equal(formatPrimaryShortcut("Enter", "macos"), "⌘Enter");
  assert.equal(formatPrimaryShortcut("Enter", "windows"), "Ctrl+Enter");

  assert.equal(
    formatShortcutHint("Tip: Press {shortcut} to toggle", "K", "macos"),
    "Tip: Press ⌘K to toggle",
  );
  assert.equal(
    formatShortcutHint("Tip: Press {shortcut} to toggle", "K", "linux"),
    "Tip: Press Ctrl+K to toggle",
  );
});

test("avatar-crop fits full horizontal and vertical images and maps movable square crop box", () => {
  // Horizontal 800x400 image fitted into 360x300 stage -> 360x180
  const horiz = fitImageToStage(800, 400, 360, 300);
  assert.deepEqual(horiz, { width: 360, height: 180 });

  // Vertical 400x800 image fitted into 360x300 stage -> 150x300
  const vert = fitImageToStage(400, 800, 360, 300);
  assert.deepEqual(vert, { width: 150, height: 300 });

  // Clamp square box (180x180) on horizontal 360x180 stage: cx must stay within [90, 270]
  assert.deepEqual(clampCropBoxCenter(10, 50, 360, 180, 180), { cx: 90, cy: 90 });
  assert.deepEqual(clampCropBoxCenter(500, 50, 360, 180, 180), { cx: 270, cy: 90 });

  // Moving crop square to far right of horizontal 800x400 image -> sx = 400, sy = 0, sSize = 400
  assert.deepEqual(computeSquareCropFromStage(800, 400, 360, 180, 270, 90, 180), {
    sx: 400,
    sy: 0,
    sSize: 400,
  });

  // Moving crop square to bottom of vertical 400x800 image (150x300 stage, 150x150 box at cy = 225) -> sx = 0, sy = 400, sSize = 400
  assert.deepEqual(computeSquareCropFromStage(400, 800, 150, 300, 75, 225, 150), {
    sx: 0,
    sy: 400,
    sSize: 400,
  });

  // Smaller 50% crop box (90x90) centered on horizontal 800x400 image -> sx = 300, sy = 100, sSize = 200
  assert.deepEqual(computeSquareCropFromStage(800, 400, 360, 180, 180, 90, 90), {
    sx: 300,
    sy: 100,
    sSize: 200,
  });
});

test("refund estimates share the discount, settle the last cent, and never exceed what is left", () => {
  const line = { id: "a", quantity: 3, refundedQuantity: 0, lineTotal: "10.00" };
  const one = [{ salesOrderItemId: "a", quantity: 1 }];
  const order = (totalAmount, refundedAmount = "0", refundedQuantity = 0) => ({
    totalAmount,
    refundedAmount,
    items: [{ ...line, refundedQuantity }],
  });
  assert.equal(estimateRefundCents(order("10.00"), one), 333);
  assert.equal(estimateRefundCents(order("5.00"), one), 167);
  assert.equal(estimateRefundCents(order("5.00", "3.33", 2), one), 167);
  assert.equal(estimateRefundCents(order("5.00", "4.90", 1), one), 10);
  assert.equal(estimateRefundCents(order("5.00"), []), 0);
  assert.equal(estimateRefundCents({ ...order("0"), items: [{ ...line, lineTotal: 0 }] }, one), 0);
});

test("contentSecurityPolicy allows the API and only scripts with the nonce", () => {
  const policy = contentSecurityPolicy({ nonce: "abc", apiUrl: "https://api.example.com/api", isDevelopment: false });
  assert.match(policy, /script-src 'self' 'nonce-abc' 'strict-dynamic';/);
  assert.match(policy, /connect-src 'self' https:\/\/api\.example\.com;/);
  assert.doesNotMatch(policy, /unsafe-eval/);
  const sameSite = contentSecurityPolicy({ nonce: "abc", apiUrl: "/api", isDevelopment: true });
  assert.match(sameSite, /connect-src 'self' ws:;/);
  assert.match(sameSite, /'unsafe-eval'/);
});

test("clearing stock also clears the product lists, which include it", async () => {
  let reads = 0;
  const read = () => readResource("stock-scope", "/products?limit=21", async () => ++reads);
  assert.equal(await read(), 1);
  clearResourceCache("/customers");
  assert.equal(await read(), 1);
  clearResourceCache("/inventory-stock");
  assert.equal(await read(), 2);
});

test("held carts and shift reviews refresh only what they change", () => {
  assert.deepEqual(invalidationPathsForLiveEvent("HELD_CARTS_CHANGED"), ["/held-carts"]);
  assert.deepEqual(invalidationPathsForLiveEvent("CASH_SHIFT_REVIEWED"), ["/cash-shifts", "/statistics", "/finance", "/activity"]);
});

test("checkout rounds half-cent tax up and disables points with no value", () => {
  assert.equal(calculateOrderTotals({ subtotal: 100.5, taxRate: 1, manualDiscount: 0, promoDiscount: 0, points: 0, pointValue: 1, taxInclusive: false }).taxAmount, 1.01);
  assert.equal(calculateOrderTotals({ subtotal: 0.35, taxRate: 10, manualDiscount: 0, promoDiscount: 0, points: 0, pointValue: 1, taxInclusive: false }).taxAmount, 0.04);
  assert.equal(maxPointsFor(9, 0, 0, 0), 0);
});

test("planning projects actual units without rounding the daily mean", () => {
  const kpi = { sold: 2, observedDays: 7 };
  assert.equal(demand(kpi, 7), 2);
  assert.equal(demand(kpi, 14, 25), 5);
  assert.equal(demand(kpi, 30, -50), 5);
  assert.equal(demand({ ...kpi, sold: 0 }, 7), 0);
  assert.equal(demand({ sold: null, observedDays: 0 }, 7), null);
});

test("delivery stress reserves outbound but never credits unreceived supply", () => {
  const line = { quantity: 10, flow: { outbound: 3, inbound: 10, ordered: 20, late: 5 },
    kpi: { sold: 14, observedDays: 7 }, policy: { leadDays: 3 } };
  const scenario = { horizon: 30, delay: 3, change: 50 };
  assert.deepEqual(exposure(line, scenario), { available: 7, days: 6, gap: 11 });
  assert.equal(exposure(line, { ...scenario, delay: 0, change: 0 }).gap, 0);
  assert.equal(exposure({ ...line, kpi: { sold: null, observedDays: 0 } }, scenario).gap, null);
});

test("weekly shortfalls preserve unknown, ties and both policy outcomes", () => {
  const result = { folds: 1, dynamicShort: 7, fixedShort: 1 };
  assert.equal(backtest(null), "scNoSample");
  assert.equal(backtest({ ...result, folds: 0 }), "scNoSample");
  assert.equal(backtest(result), "scFixedWins");
  assert.equal(backtest({ ...result, dynamicShort: 0 }), "scDynamicWins");
  assert.equal(backtest({ ...result, dynamicShort: 1 }), "scTie");
});

test("one primary exception per SKU leaves the order unchanged", () => {
  const row = { quantity: 0, kpi: { sold: 7, observedDays: 7 }, policy: { leadDays: 2 } };
  const lines = [row, { ...row, issue: "BUDGET" }, { ...row, flow: { late: 2 } },
    { ...row, issue: "LEDGER_MISMATCH", atRisk: true }, { ...row, quantity: 10 }];
  const before = structuredClone(lines);
  const result = exceptions(lines, { horizon: 7, delay: 0, change: 0 });
  assert.deepEqual(result.map(x => x.rank), [0, 1, 3, 4]);
  assert.equal(priority("CHECK_SUPPLIER_COST_OR_LIMIT", 0, false, 8).rank, 2);
  assert.deepEqual(lines, before);
});

test("supply CSV protects identifiers and excludes blocked spend and private quotes", () => {
  const line = { sku: "=1+1", supplier: { name: "@vendor" }, quantity: 1,
    policy: { leadDays: 3 }, kpi: { sold: 7, observedDays: 7 }, purchase: { quantity: 12 },
    transfer: { quantity: 1 }, estimatedCost: "60.50" };
  const rows = planningRows({ branchId: "branch", start: "2026-01-01", until: "2026-02-01", timezone: "UTC",
    quote: "private", items: [line, { ...line, issue: "BUDGET" }] }, { horizon: 7, change: 50, delay: 3 }, 2, "USD");
  assert.deepEqual(rows[1].slice(-4), [12, 1, "USD", "60.50"]);
  assert.deepEqual(rows[2].slice(-4), [0, 0, "USD", "0.00"]);
  assert.equal(rows[1].length, rows[0].length);
  const csv = encodeCsv(rows);
  assert.ok(csv.includes("'=1+1") && csv.includes("'@vendor"));
  assert.ok(!csv.includes("private"));
});

test("live events and successful writes share dependencies without sending IDs", () => {
  const path = "/sales-orders/private/refund?storeId=secret";
  assert.equal(mutationGroup(path), "/sales-orders");
  assert.equal(mutationGroup("/sales-orders-export"), undefined);
  assert.deepEqual(invalidationPathsForMutation(path), invalidationPathsForLiveEvent("SALE_COMPLETED"));
});
