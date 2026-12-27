import assert from "node:assert/strict";
import { settings } from "./mock-profile.mjs";
import { id } from "./mock-plan.mjs";
const dayMs = 86400000;
export function calendar(
  endDay,
  days,
  holidays = "01-01,04-13,04-14,04-15,07-28,08-12,10-23,12-05,12-25,12-31",
) {
  const end = Date.parse(endDay + "T00:00:00Z");
  assert.ok(
    Number.isFinite(end) && new Date(end).toISOString().slice(0, 10) === endDay,
  );
  const dates = holidays.split(",");
  for (const date of dates)
    assert.ok(
      /^\d\d-\d\d$/.test(date) &&
        new Date("2024-" + date + "T00:00:00Z").toISOString().slice(5, 10) ===
          date,
    );
  return Array.from({ length: days }, (_, i) => {
    const date = new Date(end - (days - 1 - i) * dayMs);
    const key = date.toISOString().slice(5, 10);
    const type = dates.includes(key)
      ? "holiday"
      : [9, 10, 11].includes(date.getUTCDate())
        ? "campaign"
        : [0, 6].includes(date.getUTCDay())
          ? "weekend"
          : "weekday";
    return { time: +date, type };
  });
}
export const limits = {
  weekend: [1.4, 2],
  campaign: [1.8, 2.6],
  holiday: [1, 3],
  repeat: [0.74, 1],
  inactive: [0.2, 0.36],
  regional: [0.24, 0.4],
  slow: [0.004, 0.016],
  repeatInterval: [0.5, 1],
};
export function demand(
  seed,
  endDay,
  size,
  s,
  holidays = process.env.MOCK_HOLIDAYS,
) {
  assert.ok(Number.isInteger(seed) && seed >= 0 && seed <= 0xffffffff);
  let state = (seed + Math.imul(s + 1, 0x9e3779b1)) >>> 0;
  const rand = () => {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    return state / 4294967296;
  };
  const pick = (n) => Math.floor(rand() * n);
  const days = calendar(endDay, size.days, holidays);
  const pool = days.flatMap((d, i) =>
    Array({ weekday: 10, weekend: 17, campaign: 22, holiday: 18 }[d.type]).fill(
      i,
    ),
  );
  const count = size.orders / size.stores;
  const indices = Array.from(
    { length: count },
    () => pool[pick(pool.length)],
  ).sort((a, b) => a - b);
  const last = new Map(),
    categories = [0, 0, 0, 0, 0, 0],
    groups = {};
  const active = Math.floor(size.customers * 0.8),
    tail = Math.floor(size.products * 0.9);
  const recent = [];
  let visits = 0,
    repeats = 0,
    intervals = 0,
    slow = 0,
    lines = 0,
    first = 0;
  const orders = indices
    .map((day, i) => {
      const { time, type } = days[day];
      groups[type] = (groups[type] ?? 0) + 1;
      while (first < recent.length && day - recent[first].day > 30) first++;
      let customer = null;
      if (rand() < 0.8) {
        visits++;
        customer = pick(active);
        if (rand() < 0.65 && first < recent.length) {
          for (let j = 0; j < 8; j++) {
            const candidate =
              recent[first + pick(recent.length - first)].customer;
            if (day - last.get(candidate) >= 3) {
              customer = candidate;
              break;
            }
          }
        }
        if (last.has(customer)) {
          repeats++;
          const diff = day - last.get(customer);
          if (diff >= 3 && diff <= 30) intervals++;
        }
        last.set(customer, day);
        recent.push({ day, customer });
      }
      const selected = new Set(),
        n = 1 + pick(5);
      while (selected.size < n) {
        const x = rand();
        selected.add(
          x < 0.01
            ? tail + pick(size.products - tail)
            : x < 0.21
              ? 6 * pick(Math.floor(tail / 6)) + (s % 6)
              : pick(tail),
        );
      }
      const roll = pick(100);
      return {
        store: s,
        branch: pick(size.branches),
        staff: 0,
        number: "SCALE-" + String(i + 1).padStart(6, "0"),
        customer,
        instant:
          time +
          (rand() < 0.45 ? 4 + pick(3) : 1 + pick(12)) * 3600000 +
          pick(3600000),
        outcome:
          roll < 4
            ? "REFUNDED"
            : roll < 7
              ? "CANCELLED"
              : roll < 9
                ? "DRAFT"
                : "COMPLETED",
        method: ["CASH", "QR", "CARD", "TRANSFER"][pick(4)],
        items: [...selected].map((k) => {
          categories[k % 6]++;
          lines++;
          if (k >= tail) slow++;
          return { productId: id(4, s, k), quantity: 1 + pick(3) };
        }),
      };
    })
    .sort((a, b) => a.instant - b.instant);
  const rate = (type) =>
    groups[type] / days.filter((d) => d.type === type).length;
  const metrics = {
    repeat: repeats / visits,
    inactive: 1 - last.size / size.customers,
    regional: categories[s % 6] / lines,
    slow: slow / lines,
    repeatInterval: intervals / repeats,
  };
  for (const type of ["weekend", "campaign", "holiday"])
    if (days.some((d) => d.type === type))
      metrics[type] = rate(type) / rate("weekday");
  for (const [key, value] of Object.entries(metrics)) {
    const [min, max] =
      key === "inactive" && count / size.customers === 4
        ? [0.36, 0.43]
        : limits[key];
    assert.ok(
      value >= min && value <= max,
      "Store " + s + " " + key + " outside tolerance: " + value,
    );
  }
  return {
    orders,
    summary: {
      store: s,
      groups,
      firstVisits: last.size,
      repeats,
      categories,
      metrics,
    },
  };
}

// Optional standalone calendar validation on a machine without a sized PostgreSQL volume.
if (process.argv[2] === "--validate-demand") {
  const { size, profile } = settings();
  assert.ok(profile !== "pilot", "Pilot uses the baseline generator");
  const seed = Number(process.env.MOCK_SEED ?? 42),
    endDay = process.env.MOCK_END_DAY ?? "2026-12-26";
  const ranges = {};
  let orders = 0,
    lines = 0;
  for (let store = 0; store < size.stores; store++) {
    const shard = demand(seed, endDay, size, store);
    orders += shard.orders.length;
    lines += shard.summary.categories.reduce((a, b) => a + b);
    for (const [key, value] of Object.entries(shard.summary.metrics)) {
      const [min, max] = ranges[key] ?? [Infinity, 0];
      ranges[key] = [Math.min(min, value), Math.max(max, value)];
    }
  }
  assert.equal(orders, size.orders);
  console.log(
    JSON.stringify(
      {
        profile,
        seed,
        endDay,
        stores: size.stores,
        orders,
        lines,
        ranges,
        databaseImported: false,
      },
      null,
      2,
    ),
  );
}
