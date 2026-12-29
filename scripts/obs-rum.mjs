// Test the production Next build. All API calls are intercepted inside Chromium.
import { chromium } from "playwright";
import { spawn } from "node:child_process";
import assert from "node:assert/strict";
import { setTimeout as wait } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { createServer } from "node:net";
const reservation = createServer();
await new Promise((resolve) => reservation.listen(0, "127.0.0.1", resolve));
const port = reservation.address().port;
await new Promise((resolve) => reservation.close(resolve));
const site = "http://127.0.0.1:" + port;
const server = spawn(
  process.execPath,
  [
    fileURLToPath(import.meta.resolve("next/dist/bin/next")),
    "start",
    "--hostname",
    "127.0.0.1",
    "--port",
    String(port),
  ],
  {
    cwd: "nextjsfrontend",
    env: { ...process.env, RUM_SAMPLE_RATE: "1" },
    stdio: "ignore",
    windowsHide: true,
  },
);
let browser;
try {
  for (let i = 0; i < 60; i++) {
    if (server.exitCode !== null) throw Error("Next failed to start");
    try {
      if ((await fetch(site + "/login")).ok) break;
    } catch {}
    await wait(500);
  }
  browser = await chromium.launch();
  for (const [device, width, off] of [
    ["desktop", 1440, false],
    ["mobile", 390, false],
    ["mobile", 390, true],
  ]) {
    const context = await browser.newContext({
      viewport: { width, height: 900 },
      isMobile: width < 700,
    });
    const records = [];
    await context.route("**/api/**", async (route) => {
      const req = route.request();
      if (req.url().endsWith("/metrics/rum") && req.method() === "POST")
        records.push({ text: req.postData(), headers: req.headers() });
      await route.fulfill({
        status: req.method() === "OPTIONS" ? 204 : 401,
        contentType: "application/json",
        body: req.method() === "OPTIONS" ? "" : "{}",
        headers: {
          "access-control-allow-origin": site,
          "access-control-allow-headers":
            "content-type,traceparent,authorization",
          "access-control-allow-methods": "POST,GET,OPTIONS",
        },
      });
    });
    const page = await context.newPage();
    if (off)
      await page.addInitScript(() =>
        localStorage.setItem("storepilot.rum.off", "1"),
      );
    await page.goto(site + "/login?token=PRIVATE_CANARY");
    await page.waitForTimeout(1100);
    await page
      .locator("input[type=email]")
      .fill("PRIVATE_CANARY@example.invalid");
    await page.locator("input[type=password]").fill("PRIVATE_CANARY");
    await page.evaluate(() => {
      document.addEventListener(
        "click",
        () => {
          const deadline = performance.now() + 65;
          while (performance.now() < deadline) {}
        },
        { once: true },
      );
    });
    await page.locator("form button").click();
    await page.evaluate(() => {
      window.dispatchEvent(
        new ErrorEvent("error", { message: "PRIVATE_CANARY" }),
      );
    });
    await wait(750);
    // Trigger the web-vitals visibility flush before Chromium tears down the intercepted connection.
    await page.evaluate(() => {
      Object.defineProperty(document, "visibilityState", {
        value: "hidden",
        configurable: true,
      });
      document.dispatchEvent(new Event("visibilitychange", { bubbles: true }));
    });
    await wait(800);
    const names = [];
    for (const { text, headers } of records) {
      assert.ok(Buffer.byteLength(text) <= 256);
      assert.doesNotMatch(text, /PRIVATE_CANARY|http|@/);
      for (const key of ["authorization", "cookie", "referer"])
        assert.equal(headers[key], undefined);
      const r = JSON.parse(text);
      assert.deepEqual(Object.keys(r).sort(), [
        "device",
        "name",
        "route",
        "value",
      ]);
      assert.equal(r.device, device);
      assert.equal(r.route, "/login");
      names.push(r.name);
    }
    console.log(
      device,
      off ? "opt-out" : "sampled",
      names,
      records.map((r) => r.text.length),
    );
    if (off) assert.equal(names.length, 0);
    else
      for (const key of [
        "navigation",
        "exception",
        "fetch",
        "LCP",
        "CLS",
        "INP",
      ])
        assert.ok(names.includes(key), key);
    await context.close();
  }
} finally {
  await browser?.close();
  server.kill();
}
