import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import {
  api,
  site,
  startBrowserApp,
  signIn,
  call,
  openDashboardPage,
} from "../nextjsfrontend/test/browser-app.mjs";
const dir = mkdtempSync(join(tmpdir(), "sp-images-"));
process.env.MEDIA_STORAGE_DRIVER = "disk";
process.env.PRODUCT_UPLOAD_DIR = dir;
const app = await startBrowserApp();
try {
  const context = await app.browser.newContext(); const page = await context.newPage();
  const { accessToken: token } = await signIn(page, "owner");
  const {
    body: [product],
  } = await call("/products?limit=1&view=current", { token });
  const upload = (dataUrl, access = token) =>
    call("/products/" + product.id + "/image", {
      token: access,
      method: "POST",
      data: { dataUrl },
    });
  const raw = Buffer.alloc(1600 * 1200 * 3);
  for (let i = 0; i < raw.length; i += 3) {
    const x = (i / 3) % 1600,
      y = Math.floor(i / 4800);
    raw[i] = x / 7;
    raw[i + 1] = y / 5;
    raw[i + 2] = ((x >> 6) ^ (y >> 6)) % 2 ? 230 : 50;
  }
  const source = await sharp(raw, {
    raw: { width: 1600, height: 1200, channels: 3 },
  })
    .withMetadata({ orientation: 6 })
    .jpeg({ quality: 95 })
    .toBuffer();
  const data = "data:image/jpeg;base64," + source.toString("base64");
  const staff = await call("/auth/login", {
    method: "POST",
    data: { email: "staff@storepilot.local", password: "password123" },
  });
  assert.equal((await upload(data, staff.body.accessToken)).status, 403);
  assert.equal(
    (await upload("data:image/png;base64,iVBORw0KGgo=")).status,
    400,
  );
  const result = await upload(data);
  assert.equal(result.status, 201);
  const detail = new URL(result.body.imageUrl, api).href;
  const urls = [];
  console.log("source", source.length);
  for (const [name, width, budget] of [
    ["thumb", 64, 30000],
    ["card", 320, 80000],
    ["detail", 1280, 200000],
  ]) {
    const url = detail.replace("detail.webp", name + ".webp");
    urls.push(url);
    const response = await fetch(url);
    assert.match(response.headers.get("cache-control"), /immutable/);
    const bytes = Buffer.from(await response.arrayBuffer());
    const meta = await sharp(bytes).metadata();
    assert.equal(meta.height, width);
    assert.equal(meta.width, width * 0.75);
    assert.ok(bytes.length <= budget);
    const expected = await sharp(source)
      .rotate()
      .resize({ height: width })
      .raw()
      .toBuffer();
    const actual = await sharp(bytes).raw().toBuffer();
    const mae =
      actual.reduce((n, v, i) => n + Math.abs(v - expected[i]), 0) /
      actual.length;
    console.log(name, bytes.length, meta.width, meta.height, "MAE", mae);
    assert.ok(mae < 15);
  }
  const avatar = await call("/auth/avatar", {
    token,
    method: "POST",
    data: { dataUrl: data },
  });
  assert.equal(avatar.status, 201);
  const avatarBytes = Buffer.from(
    await (await fetch(new URL(avatar.body.avatarUrl, api))).arrayBuffer(),
  );
  assert.ok(avatarBytes.length < 30000);
  assert.equal((await sharp(avatarBytes).metadata()).height, 128);
  console.log("avatar", avatarBytes.length);
  const reads = [];
  page.on("request", (r) => {
    if (r.url().includes("/products/images/")) reads.push(r.url());
  });
  for (const width of [1366, 390]) {
    await page.setViewportSize({ width, height: 850 });
    await page.goto(site + "/dashboard/products");
    const image = page.getByAltText(product.name, { exact: true }).first();
    await image.scrollIntoViewIfNeeded({ timeout: 12000 });
    await image.evaluate((i) => i.decode());
    const info = await image.evaluate((i) => [
      i.currentSrc,
      i.naturalWidth,
      i.getBoundingClientRect().width,
      i.loading,
    ]);
    assert.equal(info[0], urls[0]);
    assert.equal(info[2], 32);
    assert.equal(info[3], "lazy");
    console.log("viewport", width, "thumb decoded");
  }
  assert.ok(!reads.includes(detail));
  await page.route("**/*-thumb.webp", (r) => r.abort());
  await page.reload();
  const fallback = page.getByAltText(product.name, { exact: true }).first();
  await fallback.scrollIntoViewIfNeeded({ timeout: 12000 });
  await page.waitForFunction(
    (url) =>
      Array.from(document.images).some(
        (i) => i.currentSrc === url && i.naturalWidth > 0,
      ),
    urls[1],
  );
  await page.unroute("**/*-thumb.webp");
  const replacement = await upload(data);
  assert.equal(replacement.status, 201);
  assert.notEqual(replacement.body.imageUrl, result.body.imageUrl);
  for (const url of urls) assert.equal((await fetch(url)).status, 404);
  console.log("staff, invalid data, fallback and cleanup passed");
  await page.setViewportSize({ width: 1366, height: 900 });
  let count = 0;
  page.on("request", (r) => {
    if (r.method() === "GET" && r.url().startsWith(api + "/products?")) count++;
  });
  await page.goto(site + "/dashboard/products");
  await page.getByAltText(product.name, { exact: true }).first().waitFor();
  const first = count;
  await openDashboardPage(page, "/dashboard/customers");
  await openDashboardPage(page, "/dashboard/products");
  await page.getByAltText(product.name, { exact: true }).first().waitFor();
  assert.equal(count, first);
  const peer = await page.context().newPage();
  await peer.route(site + "/peer", (route) => route.fulfill({ contentType: "text/html", body: "peer" })); await peer.goto(site + "/peer");
  await peer.evaluate(() => {
    const c = new BroadcastChannel("storepilot-resource-invalidations");
    c.postMessage("invalidate");
    c.close();
  });
  await openDashboardPage(page, "/dashboard/customers");
  await openDashboardPage(page, "/dashboard/products");
  await page.getByAltText(product.name, { exact: true }).first().waitFor();
  assert.ok(count > first);
  console.log(
    "list reads",
    first,
    "warm extra 0, after peer invalidation",
    count - first,
  );
} finally {
  await app.browser.close();
  await app.stop();
  rmSync(dir, { recursive: true, force: true });
}
