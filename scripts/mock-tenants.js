import http from "k6/http";
import { check, fail } from "k6";
import { Trend } from "k6/metrics";
export const options = {
  scenarios: {
    tenants: {
      executor: "per-vu-iterations",
      vus: 6,
      iterations: 3,
      maxDuration: "2m",
    },
  },
  summaryTrendStats: ["count", "p(95)"],
  thresholds: { checks: ["rate==1"], iterations: ["count==18"] },
};
const timings = {};
for (const op of [
  "login",
  "catalogue",
  "foreign",
  "report",
  "sale",
  "retry",
  "refund",
  "denied",
])
  timings[op] = new Trend("op_" + op, true);
http.setResponseCallback(http.expectedStatuses(200, 201, 403));
const id = (kind, s, n = 0) =>
  "00000000-0000-4000-8000-" +
  String(kind * 10000000 + s * 100000 + n).padStart(12, "0");
let token;
function request(op, path, status, data) {
  const headers = { "Content-Type": "application/json" };
  if (token) headers.Authorization = "Bearer " + token;
  const r = http.request(
    data ? "POST" : "GET",
    "http://api:3001/api/" + path,
    data ? JSON.stringify(data) : null,
    { headers, tags: { name: op } },
  );
  timings[op].add(r.timings.duration);
  if (!check(r, { [op]: (v) => v.status === status }))
    fail(op + " status " + r.status);
  return r;
}
export default function () {
  const s = Math.floor((__VU - 1) / 3),
    role = (__VU - 1) % 3,
    storeId = id(1, s);
  if (!token)
    token = request("login", "auth/login", 201, {
      email: "demo-" + s + "-" + role + "@example.invalid",
      password: __ENV.MOCK_PASSWORD,
    }).json("accessToken");
  const catalogue = request(
    "catalogue",
    "products?storeId=" + storeId,
    200,
  ).json();
  check(catalogue, {
    "only requested store": (rows) =>
      Array.isArray(rows) &&
      rows.length > 0 &&
      rows.every((row) => row.storeId === storeId),
  });
  if (role) request("foreign", "products?storeId=" + id(1, 1 - s), 403);
  request("report", "statistics?storeId=" + storeId, 200);
  const seq = __VU * 100 + __ITER;
  const body = {
    storeId,
    branchId: id(2, s),
    orderNumber: "K6-" + seq,
    idempotencyKey: id(8, s, seq),
    items: [{ productId: id(4, s, 1), quantity: 1 }],
  };
  const sale = request("sale", "sales-orders", 201, body).json();
  check(sale, {
    "sale belongs to requested branch": (o) =>
      o.storeId === storeId &&
      o.branchId === body.branchId &&
      o.items.length === 1 &&
      o.items[0].productId === body.items[0].productId,
  });
  const replay = request("retry", "sales-orders", 201, body);
  check(replay, { "same order": (r) => r.json("id") === sale.id });
  request(
    role === 2 ? "denied" : "refund",
    "sales-orders/" + sale.id + "/refunds",
    role === 2 ? 403 : 201,
    {
      refundId: id(9, s, seq),
      items: [{ salesOrderItemId: sale.items[0].id, quantity: 1 }],
    },
  );
}
export function handleSummary(data) {
  const seconds = data.state.testRunDurationMs / 1000;
  const operations = {};
  for (const op of Object.keys(timings)) {
    const v = data.metrics["op_" + op].values;
    operations[op] = {
      count: v.count,
      p95ms: v["p(95)"],
      perSecond: v.count / seconds,
    };
  }
  return {
    stdout: JSON.stringify({
      seconds,
      operations,
      checks: data.metrics.checks.values,
    }),
  };
}
