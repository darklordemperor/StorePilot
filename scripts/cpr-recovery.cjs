const assert = require("node:assert/strict");
// In-process fault injection, confined to the disposable benchmark driver.
module.exports = async function recovery({
  db,
  storeId,
  branchId,
  ids,
  intent,
  send,
  Client,
}) {
  const original = Client.prototype.query;
  let completed = 0;
  async function reconcile() {
    const where = { storeId };
    assert.equal(await db.salesOrder.count({ where }), completed);
    assert.equal(
      await db.salesOrderItem.count({ where: { salesOrder: where } }),
      completed,
    );
    assert.equal(
      await db.salesOrderPayment.count({ where: { salesOrder: where } }),
      completed,
    );
    assert.equal(
      await db.stockMovement.count({ where: { branchId } }),
      completed,
    );
    assert.equal(await db.activityEvent.count({ where }), completed);
    const stock = await db.inventoryStock.findFirstOrThrow({
      where: { branchId, productId: ids[0] },
    });
    assert.equal(stock.quantity, 10000 - completed);
    const total = await db.salesOrderPayment.aggregate({
      where: { salesOrder: where },
      _sum: { amount: true },
    });
    assert.equal(Number(total._sum.amount), completed * 5);
  }
  for (const table of [
    "SalesOrderItem",
    "SalesOrderPayment",
    "StockMovement",
    "ActivityEvent",
    "COMMIT",
  ]) {
    const request = intent();
    let fired = false,
      inside = false;
    Client.prototype.query = function (...args) {
      const sql = String(args[0].text ?? args[0]).trim();
      if (sql.startsWith("INSERT") && sql.includes('"SalesOrder"'))
        inside = true;
      if (!fired && inside && table === "COMMIT" && sql.startsWith("COMMIT")) {
        fired = true;
        return original.apply(this, args).then(() => {
          throw Error("CPR lost commit acknowledgement");
        });
      }
      if (
        !fired &&
        inside &&
        sql.startsWith("INSERT") &&
        sql.includes('"' + table + '"')
      ) {
        fired = true;
        return Promise.reject(Error("CPR injected write failure"));
      }
      return original.apply(this, args);
    };
    let failure;
    try {
      failure = await send(request);
    } finally {
      Client.prototype.query = original;
    }
    assert(fired, table);
    assert(failure.status >= 500, table + " " + failure.status);
    if (table === "COMMIT") completed++;
    await reconcile();
    const accepted = await send(request);
    assert.equal(accepted.status, 201);
    if (table !== "COMMIT") completed++;
    assert.equal((await send(request)).sale.id, accepted.sale.id);
    await reconcile();
    console.log(table, "reconciled", completed);
  }
};
