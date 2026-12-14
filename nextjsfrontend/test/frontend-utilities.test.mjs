import { strict as assert } from "node:assert";
import { test } from "node:test";
import { encodeCode39 } from "../lib/barcode.ts";
import { createClientReference } from "../lib/client-reference.ts";
import { encodeCsv } from "../lib/csv.ts";
import { formatIsoDateTimeInTimeZone, formatYmdInTimeZone } from "../lib/dashboard-data.ts";
import { invalidationPathsForLiveEvent } from "../lib/live-events.ts";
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
