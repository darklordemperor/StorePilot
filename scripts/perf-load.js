import http from "k6/http";
import { check } from "k6";
import { Trend } from "k6/metrics";
const base = "http://host.docker.internal:3001/api";
const key = (n) => "00000000-0000-4000-8000-" + String(n).padStart(12, "0");
const date = new Date().toISOString().slice(0, 10);
const dates = "?startDate=" + date + "&endDate=" + date;
const paths = {
  dashboard: "/statistics?period=week",
  products: "/products?limit=50",
  search: "/products?search=Coffee&limit=20",
  inventory: "/inventory-stock/levels?limit=20",
  orders: "/sales-orders?limit=20",
  branches: "/statistics/branch-performance" + dates,
  report: "/sales-orders/report" + dates,
};
const timings = {};
for (const name of ["login", ...Object.keys(paths), "checkout"])
  timings[name] = new Trend("route_" + name, true);
export const options = {
  vus: 3,
  iterations: 30,
  summaryTrendStats: ["med", "p(95)", "p(99)", "max", "count"],
  thresholds: { checks: ["rate==1"], http_req_failed: ["rate==0"] },
};
export default function () {
  const params = { headers: { "Content-Type": "application/json" } };
  function record(name, r) {
    timings[name].add(r.timings.duration);
    if (!check(r, { [name]: (s) => s.status >= 200 && s.status < 300 }))
      console.error(name, r.status, String(r.body).slice(0, 150));
  }
  const auth = http.post(
    base + "/auth/login",
    JSON.stringify({
      email: "owner@storepilot.local",
      password: "password123",
    }),
    params,
  );
  record("login", auth);
  if (auth.status !== 201) return;
  params.headers.Authorization = "Bearer " + auth.json("accessToken");
  for (const name in paths) record(name, http.get(base + paths[name], params));
  record(
    "checkout",
    http.post(
      base + "/sales-orders",
      JSON.stringify({
        orderNumber: "bench-" + __ENV.RUN + "-" + __VU + "-" + __ITER,
        storeId: key(1),
        branchId: key(__VU),
        items: [{ productId: key(__VU), quantity: 1 }],
      }),
      params,
    ),
  );
}
