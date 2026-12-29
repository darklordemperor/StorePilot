import assert from "node:assert/strict";
import { mkdir, readFile, readdir, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  api,
  site,
  signIn,
  startBrowserApp,
} from "../nextjsfrontend/test/browser-app.mjs";

const root = join(import.meta.dirname, "..");
const output = join(root, "output", "ux");
const baselines = join(root, "docs", "performance", "ux-baselines");
const update = process.env.STOREPILOT_UPDATE_UX === "1";
const budget = { jsBytes: 1435537, interactionP95: 300, changedPixels: 0.01 };
const result = { budget, runs: [] };
const dates = ["2025-01-01", "2025-01-02", "2025-01-03"];
function overview(empty) {
  const zero = {
    revenue: 0,
    unitsSold: 0,
    orderCount: 0,
    productBuyCount: 0,
    customerCount: 0,
    productReturnCount: 0,
  };
  const series = empty
    ? []
    : dates.map((date, i) => ({
        date,
        revenue: 100 * (i + 1),
        orderCount: 3 + i,
        productBuyCount: 8 - i,
        unitsSold: 8 - i,
        customerCount: 2 + i,
        productReturnCount: i,
      }));
  return {
    period: "week",
    month: 1,
    year: 2025,
    startDate: dates[0],
    endDate: dates[2],
    series,
    mix: [],
    totals: Object.fromEntries(
      Object.keys(zero).map((k) => [
        k,
        series.reduce((sum, row) => sum + row[k], 0),
      ]),
    ),
  };
}
async function capture(page, target, name) {
  await page.evaluate(() => document.fonts.ready);
  const actual = await target.screenshot({
    animations: "disabled",
    style: "header.sticky {position:static!important}",
    path: join(output, name + ".png"),
  });
  const file = join(baselines, name + ".png");
  if (update) {
    await writeFile(file, actual);
    return null;
  }
  const ref = await readFile(file);
  const blank = await page.context().newPage();
  try {
    return await blank.evaluate(
      async (images) => {
        const [a, b] = await Promise.all(
          images.map(async (src) => {
            const img = new Image();
            img.src = "data:image/png;base64," + src;
            await img.decode();
            const canvas = document.createElement("canvas");
            canvas.width = img.width;
            canvas.height = img.height;
            const ctx = canvas.getContext("2d");
            ctx.drawImage(img, 0, 0);
            return ctx.getImageData(0, 0, img.width, img.height);
          }),
        );
        if (a.width !== b.width || a.height !== b.height) return 1;
        let changed = 0;
        for (let i = 0; i < a.data.length; i += 4) {
          if (
            [0, 1, 2, 3].some(
              (c) => Math.abs(a.data[i + c] - b.data[i + c]) > 24,
            )
          )
            changed++;
        }
        return changed / (a.width * a.height);
      },
      [ref, actual].map((b) => b.toString("base64")),
    );
  } finally {
    await blank.close();
  }
}
async function audit(browser, mode, language, width) {
  const run = { mode, language, width, requests: 0, samples: [], diff: {} };
  result.runs.push(run);
  const context = await browser.newContext({
    viewport: { width, height: 960 },
    colorScheme: mode,
    reducedMotion: "reduce",
    locale: "en-US",
    timezoneId: "Asia/Bangkok",
  });
  const page = await context.newPage();
  page.setDefaultTimeout(12000);
  let empty = false;
  await page.addInitScript(
    (theme) => localStorage.setItem("storepilot.theme", theme),
    mode,
  );
  await page.route(api + "/statistics?*", async (route) => {
    if (route.request().method() !== "GET") return route.continue();
    run.requests++;
    await route.fulfill({ json: overview(empty) });
  });
  const labels =
    language === "th"
      ? ["กิจกรรมการดำเนินงานรายวัน", "สัดส่วนการดำเนินงาน"]
      : ["Daily operations stack", "Operational share"];
  const controls = labels.map((name) =>
    page.getByRole("combobox", { name, exact: true }),
  );
  try {
    await signIn(page, "manager", language);
    await controls[0].waitFor();
    assert.equal(
      await page.evaluate(() =>
        document.documentElement.classList.contains("dark"),
      ),
      mode === "dark",
    );
    const panels = controls.map((c) =>
      page.locator("section").filter({ has: c }).last(),
    );
    for (const [i, control] of controls.entries()) {
      const panel = panels[i];
      await control.focus();
      await page.keyboard.press("Tab");
      assert(
        await panel
          .locator("summary")
          .evaluate((el) => el === document.activeElement),
        "focus must enter table disclosure",
      );
      await page.keyboard.press("Enter");
      const table = panel.getByRole("table", { name: labels[i] });
      await table.waitFor();
      assert.equal(await table.locator("tbody tr").count(), i === 0 ? 3 : 4);
      assert.equal(
        await table
          .locator("tbody tr")
          .first()
          .locator("td")
          .first()
          .innerText(),
        i === 0 ? "3" : "12",
      );
      await page.keyboard.press("Enter");
      await control.press("ArrowDown");
      await panel
        .locator("output")
        .filter({ hasText: i === 0 ? dates[1] : "21" })
        .waitFor();
      await control.selectOption("0");
      await control.evaluate((el) => el.blur());
      run.diff[labels[i]] = await capture(page, panel, mode + "-" + i);
      assert(
        await panel.evaluate(
          (el) =>
            el.scrollWidth <= el.clientWidth + 1 &&
            el.getAnimations({ subtree: true }).length === 0,
        ),
        "overflow or animation",
      );
    }
    assert(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
    assert.equal(run.requests, 1, "duplicate overview request");
    empty = true;
    await page.reload();
    const emptyText = language === "th" ? "ยังไม่มีข้อมูล" : "No records yet";
    await page.getByText(emptyText, { exact: true }).nth(1).waitFor();
    assert.equal(await controls[0].count(), 0);
    assert.equal(await controls[1].count(), 0);
    assert.equal(run.requests, 2);
    let trends = 0;
    page.on("request", (r) => {
      if (r.method() === "GET" && r.url().includes("/statistics/sales-trends?"))
        trends++;
    });
    await page.goto(
      site +
        "/dashboard/branch-performance?startDate=2025-01-01&endDate=2025-01-03&metric=net",
    );
    const slider = page.getByRole("slider", {
      name: language === "th" ? "เลือกวันบนกราฟ" : "Inspect a day",
    });
    await slider.waitFor();
    const group = page.getByRole("group", {
      name: language === "th" ? "ตัวชี้วัดรายวัน" : "Daily metric",
    });
    assert.equal(await group.getByRole("button", { name: /\S/ }).count(), 3);
    for (const name of language === "th"
      ? ["วันก่อนหน้า", "วันถัดไป"]
      : ["Earlier day", "Later day"]) {
      assert.equal(
        await page.getByRole("button", { name, exact: true }).count(),
        1,
      );
    }
    assert(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
    for (let i = 0; i < 20; i++) {
      const button = group.getByRole("button").nth(i % 2 ? 0 : 2);
      const before = performance.now();
      await button.click();
      await group
        .locator("button[aria-pressed=true]")
        .filter({ hasText: await button.innerText() })
        .waitFor();
      await page.evaluate(
        () =>
          new Promise((resolve) =>
            requestAnimationFrame(() =>
              requestAnimationFrame(() => resolve(true)),
            ),
          ),
      );
      run.samples.push(Number((performance.now() - before).toFixed(2)));
    }
    run.interactionP95 = [...run.samples].sort((a, b) => a - b)[18];
    run.trendRequests = trends;
    assert.equal(trends, 1, "local metric changes must not reload");
    assert(
      run.interactionP95 < budget.interactionP95,
      "interaction p95 exceeded",
    );
    assert(
      Object.values(run.diff).every(
        (n) => n === null || n <= budget.changedPixels,
      ),
      "visual regression",
    );
  } catch (error) {
    await page
      .screenshot({ path: join(output, mode + "-failure.png"), fullPage: true })
      .catch(() => {});
    throw error;
  } finally {
    await page.context().close();
  }
}
await mkdir(output, { recursive: true });
if (update) await mkdir(baselines, { recursive: true });
const chunks = join(root, "nextjsfrontend", ".next", "static", "chunks");
const names = (await readdir(chunks)).filter((n) => n.endsWith(".js"));
result.files = names.length;
result.jsBytes = (
  await Promise.all(names.map(async (n) => (await stat(join(chunks, n))).size))
).reduce((a, b) => a + b, 0);
let app;
try {
  assert(
    result.files && result.jsBytes <= budget.jsBytes,
    "client JS exceeded budget",
  );
  app = await startBrowserApp();
  await audit(app.browser, "light", "th", 390);
  await audit(app.browser, "dark", "en", 1440);
} catch (error) {
  result.error = String(error);
  throw error;
} finally {
  await writeFile(
    join(output, "results.json"),
    JSON.stringify(result, null, 2) + "\n",
  );
  console.log(JSON.stringify(result));
  if (app) {
    try {
      await app.browser.close();
    } finally {
      await app.stop();
    }
  }
}
