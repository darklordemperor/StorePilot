import lighthouse from "lighthouse";
import { launch } from "chrome-launcher";
import { chromium } from "playwright";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { mkdirSync, writeFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import assert from "node:assert/strict";
const port = 3192;
const url = "http://127.0.0.1:" + port + "/login";
const next = createRequire(
  new URL("../nextjsfrontend/package.json", import.meta.url),
).resolve("next/dist/bin/next");
const server = spawn(
  process.execPath,
  [next, "start", "-H", "127.0.0.1", "-p", String(port)],
  { cwd: "nextjsfrontend", windowsHide: true, stdio: "inherit" },
);
const samples = [];
try {
  for (let i = 0; i < 60; i++) {
    assert.equal(server.exitCode, null);
    try {
      if ((await fetch(url)).ok) break;
    } catch {}
    await sleep(500);
  }
  assert.equal(server.exitCode, null);
  for (let i = 0; i < 3; i++) {
    const chrome = await launch({
      chromePath: chromium.executablePath(),
      chromeFlags: ["--headless", "--disable-gpu", "--disable-dev-shm-usage"],
    });
    try {
      const { lhr } = await lighthouse(url, {
        port: chrome.port,
        onlyCategories: ["performance"],
        logLevel: "error",
        throttlingMethod: "provided",
        formFactor: "desktop",
        screenEmulation: {
          mobile: false,
          width: 1366,
          height: 850,
          deviceScaleFactor: 1,
          disabled: false,
        },
        emulatedUserAgent: false,
      });
      assert.equal(lhr.runtimeError, undefined);
      assert.equal(lhr.finalDisplayedUrl, url);
      const value = (name) => lhr.audits[name].numericValue;
      const sample = {
        score: lhr.categories.performance.score * 100,
        lcp: value("largest-contentful-paint"),
        cls: value("cumulative-layout-shift"),
        ttfb: value("server-response-time"),
      };
      console.log(sample);
      samples.push(sample);
    } finally {
      await chrome.kill();
    }
  }
  mkdirSync("output/performance", { recursive: true });
  writeFileSync(
    "output/performance/lighthouse.json",
    JSON.stringify(samples, null, 2),
  );
} finally {
  server.kill();
}
