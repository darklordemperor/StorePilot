import http from "k6/http";
import { check, sleep, fail } from "k6";
import { Trend, Counter } from "k6/metrics";
import exec from "k6/execution";

const { vus, seconds, period, limits } = JSON.parse(__ENV.PROFILE);
const cycles = seconds / period;
const trends = ["login", "refresh", "validation", "logout"].map(
  (k) => new Trend(k + "_ms", true),
);
const completed = new Counter("completed_cycles");
export const options = {
  vus,
  duration: seconds + "s",
  gracefulStop: "10s",
  thresholds: {
    http_req_failed: ["rate==0"],
    checks: ["rate==1"],
    completed_cycles: ["count==" + vus * cycles],
    login_ms: ["p(95)<" + limits[0]],
    refresh_ms: ["p(95)<" + limits[1]],
    validation_ms: ["p(95)<" + limits[2]],
    logout_ms: ["p(95)<" + limits[3]],
  },
};
function call(index, body, token, status) {
  const start = Date.now();
  const res = http.request(
    body ? "POST" : "GET",
    "http://127.0.0.1:4201/api/auth/" +
      ["login", "refresh", "me", "logout"][index],
    body ? JSON.stringify(body) : null,
    {
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: "Bearer " + token } : {}),
      },
      timeout: "8s",
      responseCallback: http.expectedStatuses(status),
    },
  );
  if (status !== 401) trends[index].add(Date.now() - start);
  if (!check(res, { expected: (r) => r.status === status }))
    fail("step " + index + " status " + res.status);
  return res.json();
}
export default function () {
  const elapsed = () => (Date.now() - exec.scenario.startTime) / 1000;
  if (__ITER >= cycles) {
    sleep(Math.max(1, seconds - elapsed() + 1));
    return;
  }
  // Distribute sign-ins, reserving the last five seconds for completed rotations.
  sleep(
    Math.max(
      0,
      __ITER * period + ((__VU - 1) * (period - 5)) / vus - elapsed(),
    ),
  );
  const email = "vu" + __VU + "@example.com";
  const a = call(0, { email, password: __ENV.FIXTURE_PASSWORD }, null, 201);
  const before = call(2, null, a.accessToken, 200);
  const b = call(1, { refreshToken: a.refreshToken }, null, 201);
  const after = call(2, null, b.accessToken, 200);
  if (
    !check(b, {
      identity: () =>
        [a.user, b.user, before, after].every((u) => u.email === email),
      rotation: () =>
        !!a.refreshToken &&
        !!b.refreshToken &&
        a.refreshToken !== b.refreshToken,
    })
  )
    fail("identity or rotation");
  call(3, { refreshToken: b.refreshToken }, null, 201);
  call(2, null, b.accessToken, 401);
  completed.add(1);
}
export function handleSummary(data) {
  const result = {};
  for (const k of [
    "login_ms",
    "refresh_ms",
    "validation_ms",
    "logout_ms",
    "http_req_failed",
    "http_reqs",
    "checks",
    "completed_cycles",
  ])
    result[k] = data.metrics[k]?.values;
  return { stdout: JSON.stringify(result) + "\n" };
}
