const assert = require("node:assert/strict");
module.exports = async function replay({
  db,
  storeId,
  branchId,
  ids,
  intent,
  send,
}) {
  const body = {
    ...intent(),
    payments: [
      { method: "CASH", amount: 2 },
      { method: "CARD", amount: 3 },
    ],
  };
  const [first, duplicate] = await Promise.all([send(body), send(body)]);
  assert.equal(first.status, 201);
  assert.equal(duplicate.status, 201);
  assert.equal(duplicate.sale.id, first.sale.id);
  const altered = await send({
    ...body,
    payments: [{ method: "CARD", amount: 5 }],
  });
  assert.equal(altered.status, 409);
  assert.equal(altered.sale.code, "SALE_REFERENCE_REUSED");
  // Simulate losing the result after commit, then retry the identical intent.
  const lost = { ...intent(), payments: body.payments };
  await send(lost).then(({ status }) => assert.equal(status, 201));
  const recovered = await send(lost);
  assert.equal(recovered.status, 201);
  assert.notEqual(recovered.sale.id, first.sale.id);
  assert.equal(await db.salesOrder.count({ where: { storeId } }), 2);
  for (const salesOrderId of [first.sale.id, recovered.sale.id]) {
    const payments = await db.salesOrderPayment.findMany({
      where: { salesOrderId },
    });
    assert.deepEqual(payments.map((p) => p.method + ":" + p.amount).sort(), [
      "CARD:3",
      "CASH:2",
    ]);
    assert.equal(await db.stockMovement.count({ where: { salesOrderId } }), 1);
  }
  assert.equal(
    (
      await db.inventoryStock.findFirstOrThrow({
        where: { branchId, productId: ids[0] },
      })
    ).quantity,
    9998,
  );
  console.log("2 intents, 2 sales, 4 payments, 2 deductions, 1 conflict");
};
