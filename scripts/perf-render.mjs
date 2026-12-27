import {
  startBrowserApp,
  site,
  signIn,
} from "../nextjsfrontend/test/browser-app.mjs";
import assert from "node:assert/strict";
import { writeFileSync, mkdirSync } from "node:fs";
const app = await startBrowserApp();
const rows = [];
try {
  const page = await app.browser.newPage({
    viewport: { width: 1366, height: 850 },
  });
  await signIn(page, "owner");
  await page.addInitScript(() => {
    const stats = (window.perfStats = {
      commits: 0,
      formatters: 0,
      long: [],
      events: [],
      cls: 0,
      lcp: 0,
    });
    window.__REACT_DEVTOOLS_GLOBAL_HOOK__ = {
      supportsFiber: true,
      inject: () => 1,
      onCommitFiberRoot() {
        stats.commits++;
      },
      onCommitFiberUnmount() {},
      onPostCommitFiberRoot() {},
    };
    for (const name of ["NumberFormat", "DateTimeFormat"]) {
      Intl[name] = new Proxy(Intl[name], {
        construct(target, args) {
          stats.formatters++;
          return Reflect.construct(target, args);
        },
      });
    }
    for (const type of [
      "longtask",
      "event",
      "layout-shift",
      "largest-contentful-paint",
    ]) {
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          if (type === "longtask") stats.long.push(entry.duration);
          if (entry.interactionId) stats.events.push(entry.duration);
          if (type === "layout-shift" && !entry.hadRecentInput)
            stats.cls += entry.value;
          if (type === "largest-contentful-paint") stats.lcp = entry.startTime;
        }
      }).observe({ type, buffered: true, durationThreshold: 16 });
    }
  });
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 3 });
  page.setDefaultTimeout(15000);
  for (const route of [
    "products",
    "customers",
    "inventory",
    "sales-orders",
    "cart",
    "dashboard",
  ]) {
    await page.goto(
      site +
        "/dashboard" +
        (route === "dashboard"
          ? ""
          : "/" + (route === "cart" ? "sales-orders" : route)),
    );
    await page.getByRole("main").waitFor();
    const search = page.locator("main input[type=search]:visible").first();
    const field =
      route === "cart"
        ? page.locator('main input[type=number][min="1"]').first()
        : search;
    if (route !== "dashboard") await field.waitFor();
    await page.waitForTimeout(1000);
    const dom = await page.locator("main *").count();
    const initial = await page.evaluate(() => ({ ...window.perfStats }));
    assert.ok(dom > 10 && initial.commits > 0, route);
    const samples = [];
    if (route !== "dashboard") {
      await field.focus();
      for (let i = 0; i < 6; i++) {
        const text = route === "cart" ? String(1 + (i % 2)) : i % 2 ? "" : "a";
        const start = performance.now();
        await field.fill(text);
        if (route === "customers") await field.press("Enter");
        await page.evaluate(
          () =>
            new Promise((resolve) =>
              requestAnimationFrame(() =>
                requestAnimationFrame(() => resolve()),
              ),
            ),
        );
        samples.push(performance.now() - start);
        assert.ok(await field.evaluate((f) => f === document.activeElement));
        await page.waitForTimeout(420);
        assert.ok(await field.evaluate((f) => f === document.activeElement));
      }
    }
    await page.mouse.wheel(0, 600);
    await page.waitForTimeout(300);
    const stats = await page.evaluate(() => window.perfStats);
    const row = {
      route,
      dom,
      initial: initial.formatters,
      commits: stats.commits - initial.commits,
      formatters: stats.formatters - initial.formatters,
      longTasks: stats.long.length,
      lcp: stats.lcp,
      cls: stats.cls,
      maxInteraction: Math.max(0, ...stats.events),
      paintMs: samples.map(Math.round),
    };
    console.log(JSON.stringify(row));
    rows.push(row);
  }
  mkdirSync("../output/performance", { recursive: true });
  writeFileSync(
    "../output/performance/render.json",
    JSON.stringify(rows, null, 2),
  );
} finally {
  await app.browser.close();
  await app.stop();
}
