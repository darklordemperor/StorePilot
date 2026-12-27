import { gzipSync } from "node:zlib";
import {
  startBrowserApp,
  signIn,
  site,
  api,
} from "../nextjsfrontend/test/browser-app.mjs";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mkdtempSync, rmSync } from "node:fs";
const dir = mkdtempSync(join(tmpdir(), "sp-metrics-"));
const samples = join(dir, "nest.jsonl");
process.env.PERF_SAMPLES = samples;
process.env.NODE_OPTIONS = [
  process.env.NODE_OPTIONS,
  '--require="' +
    fileURLToPath(new URL("./perf-monitor.cjs", import.meta.url)).replaceAll("\\", "/") +
    '"',
]
  .filter(Boolean)
  .join(" ");
let app, started;
try {
  app = await startBrowserApp();
  try {
    const login = await app.browser.newPage();
    const { accessToken } = await signIn(login, "owner");
    let state = await login.context().storageState();
    await login.close();
    for (const path of [
      "products?limit=50",
      "sales-orders?limit=50",
      "customers?limit=50",
      "inventory-stock/levels?limit=50",
    ]) {
      for (let i = 0; i < 2; i++) {
        const start = performance.now();
        const r = await fetch(api + "/" + path, {
          headers: {
            Authorization: "Bearer " + accessToken,
            "Accept-Encoding": "gzip",
          },
        });
        const body = await r.text();
        console.log(
          path,
          r.status,
          Buffer.byteLength(body),
          gzipSync(body).length,
          r.headers.get("content-encoding"),
          performance.now() - start,
        );
        assert.equal(r.status, 200);
        assert.ok(!body.includes("passwordHash"));
        const rows = JSON.parse(body);
        assert.equal((rows.items ?? rows).length, 50);
        assert.ok(gzipSync(body).length < 100 * 1024);
        assert.equal(r.headers.get("content-encoding"), "gzip");
      }
    }
    for (let run = 0; run < 6; run++) {
      const ctx = await app.browser.newContext({ storageState: state });
      const page = await ctx.newPage();
      page.setDefaultTimeout(15000);
      page.on("pageerror", (e) => console.error(e.message));
      const cdp = await ctx.newCDPSession(page);
      await cdp.send("Network.enable");
      await cdp.send("Network.setCacheDisabled", { cacheDisabled: true });
      await cdp.send("Network.emulateNetworkConditions", {
        offline: false,
        latency: 60,
        downloadThroughput: 1500000,
        uploadThroughput: 500000,
      });
      const vitals = readFileSync(
        new URL(
          "../node_modules/next/dist/compiled/web-vitals/web-vitals.js",
          import.meta.url,
        ),
        "utf8",
      );
      await page.addInitScript({
        content: `(()=>{
    const __dirname=""; const module={exports:{}};
    ${vitals}
    window.vitals={};
    for(const metric of ['LCP','INP','CLS','TTFB']){
      module.exports['on'+metric](entry=>window.vitals[metric]=entry.value,{reportAllChanges:true});
    }
  })();`,
      });
      await page.goto(site + "/dashboard/sales-orders");
      const button = page.locator("button[id^=order-link-]").first();
      await button.waitFor().catch(async (e) => {
        console.log(
          page.url(),
          (await page.locator("body").innerText()).slice(-400),
        );
        throw e;
      });
      await page.waitForTimeout(400);
      const js = await page.evaluate(() =>
        performance
          .getEntriesByType("resource")
          .filter((e) => e.name.endsWith(".js"))
          .reduce((s, e) => s + e.encodedBodySize, 0),
      );
      if (run >= 3) {
        await button.hover();
        await page.waitForTimeout(200);
      }
      const start = performance.now();
      await button.click();
      await page.locator("dialog[open]").first().waitFor();
      const open = performance.now() - start;
      await page.waitForTimeout(500);
      console.log(
        "trace",
        run,
        js,
        open,
        await page.evaluate(() => window.vitals),
      );
      await page.keyboard.press("Escape");
      await page.locator("dialog[open]").first().waitFor({ state: "hidden" });
      await button
        .evaluate((b) => b === document.activeElement)
        .then((ok) => assert.ok(ok, "focus restoration"));
      if (run === 5) {
        await button.press("Enter");
        await page.locator("dialog[open]").first().waitFor();
        await page.keyboard.press("Escape");
        await page.goto(site + "/dashboard/products");
        const [file] = await Promise.all([
          page.waitForEvent("download", { timeout: 45000 }),
          page.getByRole("button", { name: "Export CSV", exact: true }).click(),
        ]);
        const csv = readFileSync(await file.path(), "utf8");
        const skus = csv.match(/\bSKU\d+\b/g) ?? [];
        console.log("export", skus.length, "unique", new Set(skus).size);
        assert.equal(skus.length, 2000);
        assert.equal(new Set(skus).size, 2000);
      }
      state = await ctx.storageState();
      await ctx.close();
    }
    started = Date.now();
    if (!process.env.BROWSER_ONLY)
      execFileSync(
        "docker",
        [
          "run",
          "--rm",
          "-i",
          "grafana/k6:1.0.0",
          "run",
          "--quiet",
          "-e",
          "RUN=" + Date.now(),
          "-",
        ],
        {
          input: readFileSync(new URL("./perf-load.js", import.meta.url)),
          stdio: ["pipe", "inherit", "inherit"],
        },
      );
  } finally {
    await app.browser.close();
    await app.stop();
  }
  if (!process.env.BROWSER_ONLY) {
    const points = readFileSync(samples, "utf8")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line))
      .filter((point) => point.at > started);
    console.log("Nest samples", JSON.stringify(points));
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}
