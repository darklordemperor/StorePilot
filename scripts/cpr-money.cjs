const assert = require("node:assert/strict");
const {
  calculateSaleTotals,
  maxPointsFor,
} = require("../nestbackend/dist/src/sales-orders/sale-totals.js");
// Expected amounts are independent examples in currency units.
const cases = [
  [100, 5, 10, 4, 1.25, 7, false, 20, 5.6, 85.6, 68],
  [127, 5, 10, 4, 1.25, 7, true, 20, 7, 107, 89],
  [0.05, 0, 0, 0, 1, 10, false, 0, 0.01, 0.06, 0],
  [1.005, 0, 0, 0, 1, 0, false, 0, 0, 1.01, 1],
  [20, 10, 11, 0, 1, 7, true, 20, 0, 0, 0],
  [10, 0.005, 0, 0, 0, 0, false, 0.01, 0, 9.99, 0],
  [0.3, 0.1, 0.1, 1, 0.1, 7, false, 0.3, 0, 0, 1],
];
const inputs = cases.map(
  ([
    subtotal,
    manualDiscount,
    promoDiscount,
    pointsRedeemed,
    pointValue,
    taxRate,
    taxInclusive,
    discountAmount,
    taxAmount,
    totalAmount,
    limit,
  ]) => {
    const input = {
      subtotal,
      manualDiscount,
      promoDiscount,
      pointsRedeemed,
      pointValue,
      taxRate,
      taxInclusive,
    };
    assert.deepEqual(calculateSaleTotals(input), {
      subtotal,
      discountAmount,
      taxAmount,
      totalAmount,
    });
    assert.equal(
      maxPointsFor(subtotal, manualDiscount, promoDiscount, pointValue),
      limit,
    );
    return input;
  },
);
function run(n) {
  let count = 0;
  for (let i = 0; i < n; i++)
    for (const input of inputs)
      if (calculateSaleTotals(input).totalAmount > 0) count++;
  return count;
}
run(1000);
const before = process.cpuUsage();
assert.equal(run(10000), 50000);
const { user, system } = process.cpuUsage(before);
console.log({
  fixtures: inputs.length,
  iterations: 70000,
  cpuMs: (user + system) / 1000,
});
