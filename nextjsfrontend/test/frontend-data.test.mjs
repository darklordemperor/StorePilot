import { strict as assert } from "node:assert";
import { test } from "node:test";
import { clearResourceCache, readResource } from "../lib/resource-cache.ts";
import { maxOrderQuantity, priceOrderLines } from "../app/dashboard/sales-orders/order-line-data.ts";
import { encodeCsv } from "../lib/csv.ts";
import { inventoryReorderRows } from "../app/dashboard/inventory/inventory-reorder-data.ts";

test("reorder suggestions respect branch targets, zero balances and archived records", () => {
  const product = { id: "p", name: "Coffee", isActive: true };
  const branch = (id) => ({ id, name: id });
  const stock = (branchId, quantity) => ({ productId: "p", branchId, quantity, product, branch: branch(branchId) });
  const rule = (branchId, minimum, target) => ({ productId: "p", branchId, minimum, target, product, branch: branch(branchId) });
  const rows = inventoryReorderRows([
    stock("at-minimum", 4), stock("above-minimum", 8), stock("default", 10),
    { ...stock("archived", 0), branch: { ...branch("archived"), archivedAt: "2026-01-01" } },
  ], [rule("at-minimum", 4, 12), rule("above-minimum", 4, 12), rule("no-balance", 0, 3)]);

  assert.deepEqual(rows.map(({ branch, isLow, quantity, needed }) => [branch, isLow, quantity, needed]), [
    ["at-minimum", true, 4, 8], ["above-minimum", false, 8, 0], ["default", true, 10, 1], ["archived", false, 0, 0], ["no-balance", true, 0, 3],
  ]);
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
  const products = [{ id: "coffee", price: "4.35" }];
  const saved = { key: "saved", productId: "coffee", quantity: "3", savedItem: { id: "saved", unitPrice: "2.10" } };
  const fresh = { key: "new", productId: "coffee", quantity: "3" };
  const [old, current] = priceOrderLines([saved, fresh], products, new Map([["coffee", 2]]), true);
  assert.equal(old.cents, 630);
  assert.equal(current.cents, 1305);
  assert(current.insufficient);
  assert.equal(priceOrderLines([fresh], products, new Map(), false)[0].insufficient, false);
  for (const quantity of ["", "0", "2.5", "-1", String(maxOrderQuantity + 1)]) {
    const [invalid] = priceOrderLines([{ ...fresh, quantity }], products);
    assert.equal(invalid.valid, false);
    assert.equal(invalid.cents, 0);
  }
});
