import assert from "node:assert/strict";

export const pilot = {
  stores: 2,
  branches: 2,
  products: 60,
  customers: 200,
  orders: 1200,
  days: 90,
};
export const categories = [
  "Coffee",
  "Tea",
  "Bakery",
  "Snacks",
  "Fruit",
  "Juice",
];
export const id = (kind, store, n = 0) =>
  (store >= 100 ? "00000001-0000-4000-8000-" : "00000000-0000-4000-8000-") +
  String(
    store >= 100
      ? kind * 1000000000 + store * 1000000 + n
      : kind * 10000000 + store * 100000 + n,
  ).padStart(12, "0");

// Local PRNG. Credentials and receipt tokens never use this stream.
export function plan(seed, endDay, size = pilot) {
  assert.ok(
    Number.isInteger(seed) && seed >= 0 && seed <= 0xffffffff,
    "Invalid seed",
  );
  const end = Date.parse(endDay + "T00:00:00Z");
  assert.ok(
    Number.isFinite(end) && new Date(end).toISOString().slice(0, 10) === endDay,
    "Invalid end day",
  );
  let state = seed;
  const random = () =>
    (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 4294967296;
  const pick = (n) => Math.floor(random() * n);
  const days = [];
  for (let i = 0; i < size.days; i++) {
    const day = end - i * 86400000;
    days.push(day);
    if ([0, 6].includes(new Date(day).getUTCDay())) days.push(day);
  }
  const orders = Array.from({ length: size.orders }, (_, i) => {
    const store = pick(size.stores);
    const branch = pick(size.branches);
    const instant =
      days[pick(days.length)] +
      (random() < 0.45 ? 4 + pick(3) : 1 + pick(12)) * 3600000 +
      pick(3600000);
    const products = new Set();
    const lines = 1 + pick(5);
    while (products.size < lines) {
      products.add(pick(random() < 0.65 ? 12 : size.products));
    }
    const roll = pick(100);
    return {
      instant,
      store,
      branch,
      staff: size === pilot ? pick(2) : 0,
      number:
        (size === pilot ? "PILOT-" : "SMALL-") + String(i + 1).padStart(6, "0"),
      customer:
        random() < 0.25 ? null : pick(random() < 0.6 ? 40 : size.customers),
      method: ["CASH", "QR", "CARD", "TRANSFER"][pick(4)],
      outcome:
        roll < 4
          ? "REFUNDED"
          : roll < 7
            ? "CANCELLED"
            : roll < 9
              ? "DRAFT"
              : "COMPLETED",
      items: [...products].map((n) => ({
        productId: id(4, store, n),
        quantity: 1 + pick(3),
      })),
    };
  });
  return orders.sort((a, b) => a.instant - b.instant);
}
