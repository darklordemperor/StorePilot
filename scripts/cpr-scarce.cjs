const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");

module.exports = async function scarce({
  db,
  storeId,
  branchId,
  ids,
  send,
  intent,
  post,
  password,
  load,
}) {
  const [bundle, component] = ids;
  await db.productBundleItem.create({
    data: {
      bundleProductId: bundle,
      componentProductId: component,
      quantity: 2,
    },
  });
  const other = await db.branch.create({ data: { storeId, name: "Second" } });
  const passwordHash = await load("bcryptjs").hash(password, 10);
  for (const branch of [branchId, other.id]) {
    // Configure the disposable opening balance before any requests.
    if (branch === other.id)
      await db.inventoryStock.create({
        data: { branchId: branch, productId: component, quantity: 2 },
      });
    const requests = [];
    for (let i = 0; i < 3; i++) {
      const email = randomUUID() + "@example.invalid";
      await db.user.create({
        data: { storeId, branchId: branch, email, passwordHash, role: "STAFF" },
      });
      const { accessToken } = await (
        await post("auth/login", { email, password })
      ).json();
      assert(accessToken);
      const body = { ...intent(bundle), branchId: branch };
      requests.push(() => send(body, accessToken));
    }
    const outcomes = await Promise.all(requests.map((fn) => fn()));
    assert.deepEqual(outcomes.map((r) => r.status).sort(), [201, 400, 400]);
    for (const [i, result] of outcomes.entries()) {
      const retry = await requests[i]();
      assert.equal(retry.status, result.status);
      if (result.status === 201) assert.equal(retry.sale.id, result.sale.id);
      else assert.match(retry.sale.message, /Insufficient stock/);
    }
    const where = { branchId: branch };
    assert.equal(await db.salesOrder.count({ where }), 1);
    assert.equal(
      await db.salesOrderPayment.count({ where: { salesOrder: where } }),
      1,
    );
    const rows = await db.stockMovement.findMany({ where });
    assert.equal(rows.length, 1);
    assert.equal(rows[0].productId, component);
    assert.equal(rows[0].quantity, 2);
    assert.equal(
      (
        await db.inventoryStock.findFirstOrThrow({
          where: { ...where, productId: component },
        })
      ).quantity,
      0,
    );
  }
  assert.equal(
    await db.inventoryStock.count({
      where: { branch: { storeId }, quantity: { lt: 0 } },
    }),
    0,
  );
  console.log(
    "2 branches, 6 cashiers, 6 retries, 2 orders, 4 units, 0 oversells",
  );
};
