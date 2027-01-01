const assert = require("node:assert/strict");
module.exports = async function matrix({
  db,
  checkout,
  ids,
  branchId,
  storeId,
}) {
  const expected = new Map(ids.map((id) => [id, 10000]));
  const signature = (rows) =>
    rows.map((x) => x.productId + ":" + x.quantity).sort();
  async function reconcile() {
    const balances = await db.inventoryStock.findMany({ where: { branchId } });
    assert.equal(balances.length, expected.size);
    for (const balance of balances) {
      assert(balance.quantity >= 0);
      assert.equal(balance.quantity, expected.get(balance.productId));
    }
  }
  const scenarios = [];
  const check = async (items) => {
    const sale = await checkout(items);
    const salesOrderId = sale.id;
    const movements = await db.stockMovement.findMany({
      where: { salesOrderId, branchId, type: "SALE" },
    });
    assert.deepEqual(signature(movements), signature(items));
    assert.deepEqual(signature(sale.items), signature(items));
    const payment = await db.salesOrderPayment.findFirstOrThrow({
      where: { salesOrderId },
    });
    const amount = items.reduce((total, item) => total + item.quantity * 5, 0);
    assert.equal(Number(payment.amount), amount);
    assert.equal(Number(sale.totalAmount), amount);
    for (const item of items)
      expected.set(
        item.productId,
        expected.get(item.productId) - item.quantity,
      );
    await reconcile();
    scenarios.push({
      lines: items.length,
      distinct: new Set(items.map((i) => i.productId)).size,
      movements: movements.length,
      amount,
    });
  };
  const basket = ids.map((productId, i) => ({
    productId,
    quantity: 1 + (i % 3),
  }));
  for (const size of [1, 10, 50, 100]) await check(basket.slice(0, size));
  await check([basket[0], basket[1], { ...basket[0], quantity: 3 }]);
  const activity = () => db.activityEvent.count({ where: { storeId } });
  const before = await activity();
  const error = await checkout(
    [...basket.slice(0, 99), { ...basket[99], quantity: 10001 }],
    400,
  );
  assert.match(error.message, /Insufficient stock/);
  await reconcile();
  assert.equal(await activity(), before);
  return { scenarios, rollback: error.statusCode };
};
