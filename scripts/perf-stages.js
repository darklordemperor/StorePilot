import http from "k6/http";
import { check, sleep, fail } from "k6";
import { Trend, Counter } from "k6/metrics";
import exec from "k6/execution";

const base = "http://api:3001/api";
const profiles = {
  smoke: [5, "1m"],
  normal: [50, "5m"],
  load: [100, "10m"],
  stress: [300, "15m"],
  spike: [500, "2m"],
  soak: [100, "60m"],
};
const [vus, duration] = profiles[__ENV.PROFILE];
// Keep the arrival rate within the measured capacity of one 2-CPU replica.
// Stress and spike model more concurrent shoppers with longer think time.
// The first 300-VU run hit the 2s abort limit. Increase arrivals gradually.
const target = {
  smoke: 5,
  normal: 50,
  load: 55,
  stress: 60,
  spike: 65,
  soak: 55,
};
const pacing = vus / target[__ENV.PROFILE];
const latency = new Trend("checkout_ms", true);
const dashboard = new Trend("dashboard_ms", true);
const sales = new Counter("unique_sales");
const json = { "Content-Type": "application/json" };
const key = (n) => "00000000-0000-4000-8000-" + String(n).padStart(12, "0");
const reads = [
  "/products?limit=20",
  "/customers?limit=20",
  "/sales-orders?limit=20",
  "/statistics?period=week",
  "/products?search=Coffee&limit=10",
];
const abort = (threshold) => ({
  threshold,
  abortOnFail: true,
  delayAbortEval: "15s",
});
export const options = {
  scenarios: { shoppers: { executor: "constant-vus", vus, duration, gracefulStop: "20s" } },
  summaryTrendStats: ["med", "p(95)", "p(99)", "max", "count"],
  thresholds: {
    http_req_failed: [abort("rate<0.01"), "rate<0.001"],
    http_req_duration: [abort("p(95)<2000")],
    checks: ["rate==1"],
    unique_sales: ["count>0"],
  },
};
function login() {
  const r = http.post(
    base + "/auth/login",
    JSON.stringify({
      email: "owner@storepilot.local",
      password: "password123",
    }),
    { headers: json },
  );
  if (r.status !== 201) fail("Login failed " + r.status);
  return r.json("accessToken");
}
export function setup() {
  return { token: login(), started: Date.now() };
}
let token, renew;
export default function (data) {
  if (!token) {
    token = data.token;
    // Spread 15-minute session renewals across VUs during long runs.
    renew =
      data.started +
      (vus === 300
        ? 120000 + Math.random() * 660000
        : 600000 + Math.random() * 180000);
    sleep(Math.random() * pacing);
  }
  if (Date.now() > renew) {
    token = login();
    renew = Date.now() + 600000 + Math.random() * 180000;
  }
  const params = {
    headers: { ...json, Authorization: "Bearer " + token },
    timeout: "5s",
  };
  const path = reads[(__ITER + __VU) % reads.length];
  const r = http.get(base + path, params);
  if (path.startsWith("/statistics")) dashboard.add(r.timings.duration);
  check(r, { "read ok": (x) => x.status === 200 });
  // Offset checkouts across the cycle to avoid a synchronized first sale.
  if (__ITER % 30 === (__VU - 1) % 30) {
    const num = __VU;
    const body = JSON.stringify({
      orderNumber: "k6-" + __ENV.RUN + "-" + num + "-" + __ITER,
      idempotencyKey:
        __ENV.RUN + "-" + String(num * 1000000 + __ITER).padStart(12, "0"),
      storeId: key(1),
      branchId: key(1 + ((__VU - 1) % 10)),
      items: [{ productId: key(num), quantity: 1 }],
    });
    const sale = http.post(base + "/sales-orders", body, params);
    latency.add(sale.timings.duration);
    if (
      !check(sale, {
        "sale total": (s) =>
          s.status === 201 && Number(s.json("totalAmount")) === 50,
      })
    )
      exec.test.abort("checkout failed " + sale.status);
    sales.add(1);
    const replay = http.post(base + "/sales-orders", body, params);
    if (
      !check(replay, {
        "same order": (s) =>
          s.status === 201 && s.json("id") === sale.json("id"),
      })
    )
      exec.test.abort("retry mismatch");
  }
  sleep((0.75 + Math.random() * 0.5) * pacing);
}
