import assert from "node:assert/strict";
import { id } from "./mock-plan.mjs";

export async function insertBatches(model, rows, batch) {
  for (let i = 0; i < rows.length; i += batch)
    await model.createMany({ data: rows.slice(i, i + batch) });
}
export const priceCents = (s, n) => 2500 + ((n * 137 + s * 79) % 7200);
const amount = (cents) => (cents / 100).toFixed(2);
const after = (instant) => new Date(instant + 600000);

// Import closed historical snapshots in a fresh database only. This adapter is
// scoped to the fixture, never registered with Nest or available to API callers.
function historyImporter(InventoryDomainService) {
  return new (class extends InventoryDomainService {
    async initialize(
      tx,
      branchId,
      products,
      events,
      opening,
      actor,
      batch,
      size,
    ) {
      const balances = [],
        ledger = [];
      for (let i = 0; i < products.length; i += batch) {
        const group = products.slice(i, i + batch);
        const existing = await this.snapshotStockCount(tx, branchId, group);
        assert.ok(
          existing.every((x) => x.expected === 0 && x.movementCount === 0),
          "Branch already populated",
        );
      }
      for (const [n, productId] of products.entries()) {
        const key = { productId, branchId };
        const rows = events.get(productId) ?? [];
        // Opening quantities cover sales even if every return comes later.
        const initial =
          10 +
          rows.reduce((q, m) => q + (m.type === "SALE" ? m.quantity : 0), 0);
        ledger.push({
          ...key,
          type: "ADJUSTMENT",
          quantity: initial,
          createdAt: opening,
          userId: actor,
          note: "Opening balance",
        });
        let quantity = initial;
        const replenishments =
          size.inbound === undefined
            ? Number(n % 20 < 17)
            : Math.floor((n + 1) * size.inbound) - Math.floor(n * size.inbound);
        for (let j = 0; j < replenishments; j++)
          rows.push({
            type: "IN",
            quantity: 10,
            createdAt: new Date(
              +opening +
                Math.floor(
                  ((size.days ?? 90) * (j + 1)) / (replenishments + 1),
                ) *
                  86400000,
            ),
            userId: actor,
          });
        rows.sort((a, b) => a.createdAt - b.createdAt);
        for (const event of rows) {
          assert.ok(event.quantity > 0 && event.createdAt >= opening);
          quantity += event.type === "SALE" ? -event.quantity : event.quantity;
          assert.ok(quantity >= 0);
          ledger.push({ ...key, ...event });
        }
        balances.push({ ...key, quantity, createdAt: opening });
      }
      await insertBatches(tx.inventoryStock, balances, batch);
      await insertBatches(tx.stockMovement, ledger, batch);
    }
  })();
}

function history(s, b, orders, products) {
  const storeId = id(1, s),
    branchId = id(2, s, b),
    userId = id(3, s, 10 + b);
  const actor = id(3, s, b === 9 ? 0 : b + 1);
  const catalog = new Map(products.map((p, n) => [p, priceCents(s, n)]));
  const headers = [],
    items = [],
    refunds = [],
    refundLines = [],
    events = new Map();
  for (const o of orders) {
    const createdAt = new Date(o.instant),
      returnedAt = after(o.instant);
    const draft = o.outcome === "DRAFT",
      refunded = o.outcome === "REFUNDED",
      cancelled = o.outcome === "CANCELLED";
    const serial = Number(o.number.slice(6)) - 1;
    const salesOrderId = id(7, s, serial);
    const salesRefundId = id(9, s, serial);
    let total = 0;
    for (const [index, { productId, quantity }] of o.items.entries()) {
      const cents = catalog.get(productId);
      assert.ok(Number.isInteger(cents) && quantity > 0);
      total += quantity * cents;
      const lineTotal = amount(quantity * cents);
      const itemId = o.number.startsWith("SCALE-")
        ? "00000002-0000-4000-8000-" +
          String(s * 1000000 + serial * 5 + index).padStart(12, "0")
        : id(8, 0, serial * 5 + index);
      items.push({
        id: itemId,
        productId,
        salesOrderId,
        quantity,
        unitPrice: amount(cents),
        unitCost: amount(Math.floor(cents * 0.6)),
        lineTotal,
        refundedQuantity: refunded ? quantity : 0,
        createdAt,
      });
      if (draft) continue;
      if (!events.has(productId)) events.set(productId, []);
      const rows = events.get(productId);
      rows.push({ type: "SALE", salesOrderId, quantity, userId, createdAt });
      if (cancelled || refunded)
        rows.push({
          type: "RETURN",
          salesOrderId,
          quantity,
          userId: actor,
          createdAt: returnedAt,
          salesRefundId: refunded ? salesRefundId : null,
        });
      if (refunded)
        refundLines.push({
          salesRefundId,
          salesOrderItemId: itemId,
          productId,
          quantity,
          amount: lineTotal,
        });
    }
    const totalAmount = amount(total);
    headers.push({
      id: salesOrderId,
      orderNumber: o.number,
      storeId,
      branchId,
      userId,
      customerId: o.customer === null ? null : id(6, s, o.customer),
      status: o.outcome,
      subtotal: totalAmount,
      totalAmount,
      refundedAmount: refunded ? totalAmount : "0.00",
      paymentMethod: o.method,
      createdAt,
      completedAt: draft ? null : createdAt,
      cancelledAt: cancelled ? returnedAt : null,
      updatedAt: cancelled || refunded ? returnedAt : createdAt,
    });
    if (refunded)
      refunds.push({
        id: salesRefundId,
        salesOrderId,
        orderNumber: o.number,
        branchId,
        userId: actor,
        createdAt: returnedAt,
        amount: totalAmount,
      });
  }
  return { branchId, actor, headers, items, refunds, refundLines, events };
}

export async function importSmall(
  db,
  InventoryDomainService,
  orders,
  opening,
  { size, batch, workers, interrupt = false },
) {
  const importer = historyImporter(InventoryDomainService);
  const jobs = Array.from({ length: size.stores * size.branches }, () => []);
  for (const o of orders) jobs[o.store * size.branches + o.branch].push(o);
  let next = 0,
    done = 0,
    failed;
  async function worker() {
    while (!failed && next < jobs.length) {
      const index = next++;
      if (!jobs[index].length) continue;
      const s = Math.floor(index / size.branches),
        b = index % size.branches;
      const products = Array.from({ length: size.products }, (_, n) =>
        id(4, s, n),
      );
      const data = history(s, b, jobs[index], products);
      try {
        await db.$transaction(
          async (tx) => {
            await insertBatches(tx.salesOrder, data.headers, batch);
            await insertBatches(tx.salesOrderItem, data.items, batch);
            await insertBatches(tx.salesRefund, data.refunds, batch);
            await insertBatches(tx.salesRefundLine, data.refundLines, batch);
            await importer.initialize(
              tx,
              data.branchId,
              products,
              data.events,
              opening,
              data.actor,
              batch,
              size,
            );
            if (interrupt) throw Error("fixture interruption");
          },
          { timeout: 180000 },
        );
        if (++done % 5 === 0) console.log("Branches imported", done);
      } catch (error) {
        failed = error;
      }
    }
  }
  await Promise.all(Array.from({ length: workers }, worker));
  if (failed) throw failed;
}
