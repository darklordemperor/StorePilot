import assert from "node:assert/strict";
import { statfsSync } from "node:fs";
import { freemem, homedir } from "node:os";
import { pilot } from "./mock-plan.mjs";

export const small = {
  stores: 5,
  branches: 10,
  products: 2000,
  customers: 4000,
  days: 90,
  orders: 100000,
};
export const sizes = {
  pilot,
  small,
  medium: {
    stores: 20,
    branches: 10,
    users: 50,
    products: 2500,
    customers: 5000,
    days: 365,
    orders: 1000000,
    inbound: 2.7,
  },
  large: {
    stores: 100,
    branches: 10,
    users: 100,
    products: 2000,
    customers: 10000,
    days: 1095,
    orders: 5000000,
    inbound: 3.625,
  },
  enterprise: {
    stores: 500,
    branches: 10,
    users: 100,
    products: 2000,
    customers: 10000,
    days: 1825,
    orders: 20000000,
    inbound: 2.7,
  },
};
export function settings(env = process.env) {
  const profile = env.MOCK_PROFILE ?? "pilot";
  assert.ok(Object.hasOwn(sizes, profile), "Unknown mock profile");
  const batch = Number(env.MOCK_BATCH ?? 500);
  const workers = Number(env.MOCK_WORKERS ?? 2);
  assert.ok(
    Number.isInteger(batch) && batch >= 100 && batch <= 1000,
    "MOCK_BATCH must be 100..1000",
  );
  assert.ok(
    Number.isInteger(workers) && workers >= 1 && workers <= 4,
    "MOCK_WORKERS must be 1..4",
  );
  return {
    profile,
    batch,
    workers: profile === "pilot" ? 1 : workers,
    size: sizes[profile],
  };
}
export function estimate({ profile, size: s, workers, batch }) {
  const branches = s.stores * s.branches,
    balances = branches * s.products;
  const rows = {
    stores: s.stores,
    branches,
    users: profile === "pilot" ? 14 : (s.users ?? 20) * s.stores,
    products: s.stores * s.products,
    customers: s.stores * s.customers,
    balances,
    orders: s.orders,
    lines: 3 * s.orders,
    movements:
      Math.round(3 * s.orders * 1.05) +
      balances +
      (profile === "small" ? 85000 : Math.round((s.inbound ?? 0) * balances)),
  };
  const databaseMiB = Math.ceil(
    16 + (Object.values(rows).reduce((a, b) => a + b) * 900) / 1048576,
  );
  return {
    profile,
    workers,
    batch,
    rows,
    databaseMiB,
    requiredMiB: databaseMiB * 4 + 512,
    memoryMiB:
      profile === "pilot" ? 256 : (s.users ? 2048 : 1024) + workers * 128,
    estimatedSeconds: Math.ceil(s.orders / (profile === "pilot" ? 25 : 300)),
  };
}
export function capacity(report, dockerMiB, hostMiB, freeMemoryMiB) {
  assert.ok(
    Math.min(hostMiB, dockerMiB) >= report.requiredMiB,
    "Insufficient disk capacity for fixture and WAL",
  );
  assert.ok(
    freeMemoryMiB >= report.memoryMiB,
    "Insufficient free memory for fixture",
  );
}
export function checkSpace(report, dockerKiB) {
  const fs = statfsSync(homedir());
  capacity(
    report,
    Number(dockerKiB) / 1024,
    (fs.bavail * fs.bsize) / 1048576,
    freemem() / 1048576,
  );
}
if (process.argv[2] === "--estimate")
  console.log(JSON.stringify(estimate(settings()), null, 2));
if (process.argv[2] === "--check")
  checkSpace(estimate(settings()), process.argv[3]);
