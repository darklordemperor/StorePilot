import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { id } from "./mock-plan.mjs";

export async function edges({
  base,
  require,
  inventory,
  sales,
  setTime,
  endDay,
}) {
  const {
    PurchaseOrdersService,
  } = require("./dist/src/purchasing/purchase-orders.service");
  const {
    StockTransfersService,
  } = require("./dist/src/stock-transfers/stock-transfers.service");
  const {
    StockCountsService,
  } = require("./dist/src/stock-counts/stock-counts.service");
  // Only the ledger and receipt timestamps participate in the daily stock audit.
  const stockDb = base.$extends({
    query: {
      $allModels: {
        async $allOperations({ model, operation, args, query }) {
          if (
            ["StockMovement", "PurchaseReceipt"].includes(model) &&
            ["create", "createMany"].includes(operation)
          ) {
            for (const row of [args.data].flat())
              row.createdAt = new Date(Date.parse(endDay) + 4 * 3600000);
          }
          return query(args);
        },
      },
    },
  });
  const purchase = new PurchaseOrdersService(stockDb, inventory);
  const transfers = new StockTransfersService(stockDb, inventory);
  const counts = new StockCountsService(stockDb, inventory);
  const storeId = id(1, 0),
    branchId = id(2, 0, 0),
    destination = id(2, 0, 1);
  const manager = id(3, 0, 1),
    staff = id(3, 0, 2);
  const { id: productId } = await base.product.create({
    data: {
      storeId,
      name: "Bakery sample",
      sku: "EDGE-001",
      price: 100,
      cost: 40,
    },
  });
  const { id: supplierId } = await base.supplier.create({
    data: { storeId, name: "Fixture supplier" },
  });
  const po = await purchase.create(
    {
      branchId,
      supplierId,
      orderNumber: "EDGE-PO",
      items: [{ productId, quantity: 20, unitCost: 40 }],
    },
    manager,
  );
  const receipt = {
    receiptId: randomUUID(),
    items: [{ productId, quantity: 20 }],
  };
  await purchase.receive(po.id, receipt, staff);
  await purchase.receive(po.id, receipt, staff);
  const loss = (quantity) =>
    stockDb.$transaction((tx) =>
      inventory.recordMovement(tx, {
        type: "OUT",
        reason: "EXPIRED",
        productId,
        quantity,
        branchId,
        userId: staff,
      }),
    );
  await loss(2);
  await assert.rejects(loss(19), /Insufficient stock/);
  const transfer = await transfers.create(
    {
      sourceBranchId: branchId,
      destinationBranchId: destination,
      items: [{ productId, quantity: 5 }],
    },
    staff,
  );
  await transfers.approve(transfer.id, manager);
  await transfers.receive(transfer.id, id(3, 0, 5));
  const count = await counts.open(
    { branchId, productIds: [productId] },
    manager,
  );
  await counts.submit(count.id, { items: [{ productId, counted: 12 }] }, staff);
  await counts.review(
    count.id,
    { decision: "RECONCILE", reason: "One missing unit" },
    manager,
  );
  await base.inventoryReorderRule.create({
    data: { branchId, productId, minimum: 12, target: 25 },
  });
  await base.store.update({
    where: { id: storeId },
    data: { pointsEarnAmount: 10 },
  });
  await base.promoCode.create({
    data: { storeId, code: "EDGE10", type: "FIXED", value: 10 },
  });
  const saleDay = Date.parse(endDay) + 86400000 + 4 * 3600000;
  setTime(new Date(saleDay));
  const order = await sales.create(
    {
      storeId,
      branchId,
      customerId: id(6, 0, 1),
      orderNumber: "EDGE-SALE",
      items: [{ productId, quantity: 2 }],
      promoCode: "EDGE10",
      taxRate: 7,
      taxInclusive: false,
      payments: [
        { method: "CASH", amount: 100 },
        { method: "CARD", amount: 103.3 },
      ],
    },
    staff,
  );
  assert.equal(Number(order.totalAmount), 203.3);
  assert.equal(Number(order.taxAmount), 13.3);
  assert.equal(Number(order.discountAmount), 10);
  setTime(new Date(saleDay + 86400000));
  const refund = {
    refundId: randomUUID(),
    items: [{ salesOrderItemId: order.items[0].id, quantity: 1 }],
  };
  const returned = await sales.refund(order.id, refund, manager);
  await sales.refund(order.id, refund, manager);
  assert.equal(Number(returned.refundedAmount), 101.65);
  await assert.rejects(
    sales.refund(
      order.id,
      {
        refundId: randomUUID(),
        items: [{ salesOrderItemId: order.items[0].id, quantity: 2 }],
      },
      manager,
    ),
  );
  const stock = await base.inventoryStock.findMany({
    where: { productId },
    orderBy: { branchId: "asc" },
  });
  assert.deepEqual(
    stock.map((s) => s.quantity),
    [11, 5],
  );
  const received = await base.purchaseReceiptLine.aggregate({
    where: { productId },
    _sum: { quantity: true },
  });
  assert.equal(received._sum.quantity, 20);
  const points = await base.customerPointEntry.findMany({
    where: { salesOrderId: order.id },
    select: { points: true },
  });
  assert.deepEqual(
    points.map((x) => x.points).sort((a, b) => a - b),
    [-10, 20],
  );
  assert.equal(
    await base.salesOrderPayment.count({ where: { salesOrderId: order.id } }),
    2,
  );
  return {
    received: 20,
    waste: 2,
    transferred: 5,
    countAdjustment: -1,
    closing: stock.map((s) => s.quantity),
    points: points.map((x) => x.points),
    sale: 203.3,
    refund: 101.65,
  };
}
