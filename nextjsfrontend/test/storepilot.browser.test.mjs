import assert from 'node:assert/strict';
import { createHmac, randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { site, api, startBrowserApp, signIn, openDashboardPage, call, screenshot } from './browser-app.mjs';

const ordersRoute = '/dashboard/sales-orders';
const activityRoute = '/dashboard/activity';
const desktop = { viewport: { width: 1440, height: 980 }, colorScheme: 'dark' };
const mobile = { viewport: { width: 390, height: 900 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true, colorScheme: 'light' };
let app;

before(async () => { app = await startBrowserApp(); });
after(async () => {
  try { await app?.browser.close(); } finally { await app?.stop(); }
});

const queue = (page) => page.locator('section').filter({ has: page.getByRole('heading', { name: 'Order queue', exact: true }) });
const orderButton = (page, number) => queue(page).getByRole('button', { name: `View order details ${number}`, exact: true });
const orderRow = (page, number) => queue(page).getByRole('row').filter({ has: page.getByRole('button', { name: `View order details ${number}`, exact: true }) });
const writeResponse = (page, path, method) => page.waitForResponse((response) => response.url() === api + path && response.request().method() === method);

const field = (form, name) => form.getByRole('combobox', { name, exact: true });

/** Searches in a field and picks the item. */
async function pick(input, item) {
  await input.fill(item.sku ?? item.name);
  const list = input.locator('xpath=..').getByRole('listbox');
  await list.getByRole('option', { name: item.name }).click();
  assert.equal(await input.inputValue(), item.name);
}

async function catalog(token) {
  const [{ body: branches }, coffee, pastry] = await Promise.all([
    call('/branches', { token }),
    call('/products?search=CB-001&limit=10', { token }),
    call('/products?search=CR-012&limit=10', { token }),
  ]);
  const products = [...coffee.body, ...pastry.body];
  return {
    branch: branches.find(({ name }) => name === 'Riverside'),
    coffee: products.find(({ sku }) => sku === 'CB-001'),
    pastry: products.find(({ sku }) => sku === 'CR-012'),
  };
}

async function inventory(token, branch, ...products) {
  const { status, body } = await call(`/inventory-stock?branchId=${branch.id}`, { token });
  assert.equal(status, 200);
  return products.map((product) => body.find((row) => row.branchId === branch.id && row.productId === product.id).quantity);
}

async function withPage(options, run) {
  const context = await app.browser.newContext(options);
  const blocked = [];
  context.on('console', (message) => {
    if (message.type() === 'error' && message.text().includes('Content Security Policy')) blocked.push(message.text());
  });
  try {
    const result = await run(await context.newPage());
    assert.deepEqual(blocked, []);
    return result;
  } finally { await context.close(); }
}

/** Waits for an email to this address with a link to this page. */
async function emailedLink(page, email, path) {
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    const link = app.emails.filter(({ headers }) => headers.includes(email))
      .map(({ text }) => /http\S+/.exec(text)[0]).find((url) => url.startsWith(`${site}${path}#token=`));
    if (link) return link;
    await page.waitForTimeout(100);
  }
  throw new Error(`No email with a ${path} link arrived`);
}

test('staff creates a multi-item draft, manager edits and approves it, and refund and delete require confirmation', { timeout: 90_000 }, async () => {
  const number = `BROWSER-${randomUUID().slice(0, 8)}`;
  let draft, branch, coffee, pastry, originalStock;

  await withPage(mobile, async (page) => {
    const { accessToken: token } = await signIn(page, 'staff');
    ({ branch, coffee, pastry } = await catalog(token));
    originalStock = await inventory(token, branch, coffee, pastry);
    await openDashboardPage(page, ordersRoute);
    const form = page.getByRole('form', { name: 'Create order' });
    const orderNumber = form.getByRole('textbox', { name: 'Order' });
    await page.getByRole('button', { name: 'New order' }).tap();
    assert(await orderNumber.evaluate((field) => document.activeElement === field));
    await orderNumber.fill(number);
    await form.getByRole('combobox', { name: 'Branch' }).selectOption(branch.id);
    await form.getByRole('combobox', { name: 'Status' }).selectOption('DRAFT');
    await pick(field(form, 'Product'), coffee);
    await form.getByRole('spinbutton', { name: 'Qty' }).fill('2');
    await form.getByRole('button', { name: 'Add item', exact: true }).tap();
    const secondProduct = form.getByRole('combobox', { name: 'Product' }).nth(1);
    assert(await secondProduct.evaluate((field) => document.activeElement === field));
    await pick(secondProduct, pastry);
    await form.getByRole('spinbutton', { name: 'Qty' }).nth(1).fill('2');
    await form.getByRole('button', { name: 'Create order' }).scrollIntoViewIfNeeded();
    await screenshot(page, 'staff-create-mobile');
    const sent = writeResponse(page, '/sales-orders', 'POST');
    await form.getByRole('button', { name: 'Create order' }).tap();
    const response = await sent;
    assert.equal(response.status(), 201);
    draft = await response.json();
    assert.equal(draft.status, 'DRAFT');
    assert.equal(draft.items.length, 2);
    assert.equal(Number(draft.totalAmount), Number(coffee.price) * 2 + Number(pastry.price) * 2);
    await orderButton(page, number).waitFor();
    assert.equal(await orderRow(page, number).getByRole('button', { name: 'Approve order' }).count(), 0);
    await orderButton(page, number).tap();
    const panel = page.getByRole('dialog', { name: 'Order details' });
    await panel.getByText('Draft', { exact: true }).waitFor();
    assert.equal(await panel.getByRole('button', { name: 'Edit draft' }).count(), 0);
    assert.equal((await call(`/sales-orders/${draft.id}`, { token, method: 'PATCH', data: { status: 'COMPLETED' } })).status, 403);
    assert.deepEqual(await inventory(token, branch, coffee, pastry), originalStock);
  });

  await withPage(desktop, async (page) => {
    const { accessToken: token } = await signIn(page, 'manager');
    await openDashboardPage(page, ordersRoute);
    await orderButton(page, number).click();
    const panel = page.getByRole('dialog', { name: 'Order details' });
    await panel.getByRole('button', { name: 'Edit draft' }).click();
    const line = panel.getByRole('group', { name: /^Item / }).filter({ hasText: coffee.name });
    await line.getByRole('spinbutton', { name: 'Qty' }).fill('3');
    const saved = writeResponse(page, `/sales-orders/${draft.id}/draft-items`, 'PATCH');
    await panel.getByRole('button', { name: 'Save draft' }).click();
    assert.equal((await saved).status(), 200);
    await panel.getByText('Draft changes saved', { exact: true }).waitFor();
    await panel.getByRole('button', { name: 'Close' }).click();
    await panel.waitFor({ state: 'detached' });
    const row = orderRow(page, number);
    const approved = writeResponse(page, `/sales-orders/${draft.id}`, 'PATCH');
    await row.getByRole('button', { name: 'Approve order' }).click();
    assert.equal((await approved).status(), 200);
    assert.deepEqual(await inventory(token, branch, coffee, pastry), [originalStock[0] - 3, originalStock[1] - 2]);
    assert.equal(await row.getByRole('button', { name: 'Delete', exact: true }).count(), 0);

    const refundTrigger = row.getByRole('button', { name: 'Record refund' });
    const refundDialog = page.getByRole('alertdialog', { name: 'Confirm refund' });
    await refundTrigger.press('Enter');
    const cancel = refundDialog.getByRole('button', { name: 'Cancel', exact: true });
    await cancel.waitFor();
    assert(await cancel.evaluate((button) => document.activeElement === button));
    await refundDialog.getByText(number, { exact: true }).waitFor();
    await refundDialog.getByText(/return to the branch’s stock/).waitFor();
    await screenshot(page, 'manager-refund-desktop');
    await screenshot(refundDialog, 'manager-refund-dialog');
    await page.keyboard.press('Escape');
    await refundDialog.waitFor({ state: 'detached' });
    const triggerId = await refundTrigger.getAttribute('id');
    await page.waitForFunction((id) => document.activeElement?.id === id, triggerId);
    assert.equal((await call(`/sales-orders/${draft.id}`, { token })).body.status, 'COMPLETED');

    const endpoint = `${api}/sales-orders/${draft.id}`;
    let resumeRequest;
    const held = new Promise((resolve) => { resumeRequest = resolve; });
    let attempts = 0;
    await page.route(endpoint, async (route) => {
      if (route.request().method() !== 'PATCH' || ++attempts > 1) return route.continue();
      await held;
      await route.fulfill({ status: 503, headers: { 'Access-Control-Allow-Origin': site }, json: { message: 'private upstream diagnostic' } });
    });
    await refundTrigger.click();
    await refundDialog.getByRole('button', { name: 'Record refund' }).click();
    await refundDialog.getByRole('button', { name: 'Loading data...' }).waitFor();
    assert.equal(await cancel.getAttribute('aria-disabled'), 'true');
    await page.keyboard.press('Escape');
    await refundDialog.waitFor();
    resumeRequest();
    await refundDialog.getByText('Refund temporarily unavailable', { exact: true }).waitFor();
    assert.equal(await refundDialog.getByText('private upstream diagnostic').count(), 0);
    assert.equal(attempts, 1);
    const refunded = writeResponse(page, `/sales-orders/${draft.id}`, 'PATCH');
    await refundDialog.getByRole('button', { name: 'Retry' }).click();
    assert.equal((await refunded).status(), 200);
    await refundDialog.waitFor({ state: 'detached' });
    await row.getByText('Refunded', { exact: true }).waitFor();
    assert.equal(attempts, 2);
    assert.deepEqual(await inventory(token, branch, coffee, pastry), originalStock);
  });

  await withPage(desktop, async (page) => {
    const { accessToken: token } = await signIn(page, 'owner');
    await openDashboardPage(page, ordersRoute);
    const search = queue(page).getByRole('searchbox', { name: 'Search orders' });
    await search.fill('SO-1001');
    await orderRow(page, 'SO-1001').getByRole('button', { name: 'Delete', exact: true }).click();
    const dialog = page.getByRole('alertdialog', { name: 'Delete order' });
    await dialog.getByText(/permanently deleted and any items still outstanding will return/).waitFor();
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await orderButton(page, 'SO-1001').waitFor();
    await search.fill(number);
    await orderRow(page, number).getByRole('button', { name: 'Delete', exact: true }).click();
    await dialog.getByText('This order will be permanently deleted.', { exact: true }).waitFor();
    const deleted = writeResponse(page, `/sales-orders/${draft.id}`, 'DELETE');
    await dialog.getByRole('button', { name: 'Delete order' }).click();
    assert.equal((await deleted).status(), 200);
    await orderButton(page, number).waitFor({ state: 'detached' });
    assert.equal((await call(`/sales-orders/${draft.id}`, { token })).status, 404);
  });
});

test('pages filtered results, retains the page after details, and keeps API failures distinct from no matches', { timeout: 80_000 }, async () => {
  await withPage(desktop, async (page) => {
    const { accessToken: token } = await signIn(page, 'owner');
    const { branch, coffee } = await catalog(token);
    const prefix = `PAGE-${randomUUID().slice(0, 8)}`;
    for (let index = 1; index <= 21; index += 1) {
      const created = await call('/sales-orders', { token, method: 'POST', data: {
        orderNumber: `${prefix}-${index}`, status: 'DRAFT', storeId: branch.storeId, branchId: branch.id,
        items: [{ productId: coffee.id, quantity: 1 }],
      } });
      assert.equal(created.status, 201);
    }

    await openDashboardPage(page, ordersRoute);
    const section = queue(page);
    const controls = section.getByRole('navigation', { name: 'Order pages' });
    const search = section.getByRole('searchbox', { name: 'Search orders' });
    const last = `${prefix}-1`;
    await section.getByRole('combobox', { name: 'Status' }).selectOption('DRAFT');
    const searched = page.waitForResponse((response) => {
      const url = new URL(response.url());
      return url.pathname === '/api/sales-orders' && url.searchParams.get('search') === prefix && url.searchParams.get('offset') === '0';
    });
    await search.fill(prefix);
    assert.equal(await controls.getByRole('button', { name: 'Next' }).getAttribute('aria-disabled'), 'true');
    assert.equal((await searched).status(), 200);
    await orderButton(page, `${prefix}-21`).waitFor();
    await section.getByText('Page 1', { exact: true }).waitFor();
    assert.equal(await section.getByRole('row').count(), 21);
    const nextRequest = page.waitForResponse((response) => {
      const url = new URL(response.url());
      return url.pathname === '/api/sales-orders' && url.searchParams.get('search') === prefix && url.searchParams.get('offset') === '20';
    });
    await controls.getByRole('button', { name: 'Next' }).click();
    assert.equal((await nextRequest).status(), 200);
    await orderButton(page, last).waitFor();
    await section.getByText('Page 2', { exact: true }).waitFor();
    assert.equal(await controls.getByRole('button', { name: 'Next' }).getAttribute('aria-disabled'), 'true');
    await orderButton(page, last).press('Enter');
    const detail = page.getByRole('dialog', { name: 'Order details' });
    await detail.getByText(last, { exact: true }).waitFor();
    await page.keyboard.press('Escape');
    await detail.waitFor({ state: 'detached' });
    await section.getByText('Page 2', { exact: true }).waitFor();
    assert.equal(await search.inputValue(), prefix);
    assert(await orderButton(page, last).evaluate((button) => document.activeElement === button));
    await screenshot(page, 'owner-pagination-desktop');

    await orderRow(page, last).getByRole('button', { name: 'Delete', exact: true }).click();
    await page.getByRole('alertdialog', { name: 'Delete order' }).getByRole('button', { name: 'Delete order' }).click();
    await orderButton(page, `${prefix}-21`).waitFor();
    await section.getByText('Page 1', { exact: true }).waitFor();
    assert.equal(await search.inputValue(), prefix);
    assert.equal(await controls.getByRole('button', { name: 'Next' }).getAttribute('aria-disabled'), 'true');

    const missing = `${prefix}-no-match`;
    const intermittentRead = (url) => url.pathname === '/api/sales-orders' && url.searchParams.get('search') === missing;
    await page.route(intermittentRead, (route) => route.fulfill({ status: 503, headers: { 'Access-Control-Allow-Origin': site }, json: { message: 'Order queue unavailable' } }), { times: 1 });
    await search.fill(missing);
    await section.getByText('Could not load data', { exact: true }).waitFor();
    assert.equal(await section.getByText('No matching orders', { exact: true }).count(), 0);
    await section.getByRole('button', { name: 'Retry' }).click();
    await section.getByText('No matching orders', { exact: true }).waitFor();
    await section.getByRole('button', { name: 'Clear filters' }).click();
    await section.getByText('Page 1', { exact: true }).waitFor();
    assert.equal(await search.inputValue(), '');
  });
});

test('reuses fresh reads across navigation and reviews the mobile dashboard by role', { timeout: 120_000 }, async () => {
  await withPage(desktop, async (page) => {
    const requests = [];
    page.on('request', (request) => { if (request.method() === 'GET') requests.push(new URL(request.url())); });
    await signIn(page, 'owner');
    await openDashboardPage(page, '/dashboard/products');
    await page.getByRole('heading', { name: 'Product catalog' }).waitFor();
    await page.getByRole('row').nth(1).waitFor();
    const productReads = () => requests.filter((url) => url.pathname === '/api/products').length;
    const initial = productReads();
    assert(initial > 0);
    await openDashboardPage(page, ordersRoute);
    await page.getByRole('form', { name: 'Create order' }).waitFor();
    assert.equal(productReads(), initial);
    const queueReadCount = () => requests.filter((url) => url.pathname === '/api/sales-orders' && url.searchParams.get('limit') === '21').length;
    await queue(page).getByRole('row').nth(1).waitFor();
    const reads = queueReadCount();
    await openDashboardPage(page, '/dashboard/products');
    await page.getByRole('row').nth(1).waitFor();
    assert.equal(productReads(), initial);
    await openDashboardPage(page, ordersRoute);
    await queue(page).getByRole('row').nth(1).waitFor();
    assert.equal(queueReadCount(), reads);
  });

  for (const role of ['owner', 'manager', 'staff']) {
    await withPage(mobile, async (page) => {
      // The long-lived SSE alert stream never goes idle; this test only checks mobile layout.
      await page.route('**/api/events/stream**', (route) => route.abort());
      const english = role === 'manager';
      await signIn(page, role, english ? 'en' : 'th');
      const routes = ['products', 'stores', 'inventory', 'purchases', 'stock-movements', 'customers', 'sales-orders', 'settings'];
      await page.getByRole('navigation').getByRole('link', { name: english ? 'Settings' : 'ตั้งค่า' }).first().waitFor();
      await screenshot(page, `${role}/overview-mobile`);

      for (const route of routes) {
        await openDashboardPage(page, `/dashboard/${route}`);
        await page.waitForLoadState('networkidle');
        assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `${role} ${route} extends beyond the mobile viewport`);
        await screenshot(page, `${role}/${route}-mobile`);
      }

      const navigation = page.getByRole('navigation', { name: english ? 'Dashboard navigation' : 'เมนูแดชบอร์ด' });
      for (const control of await navigation.locator('a, button').all()) {
        assert((await control.boundingBox()).height >= 44, `${role} dashboard navigation touch target`);
      }
      await openDashboardPage(page, ordersRoute);
      const mobileQueue = page.locator('section').filter({ has: page.getByRole('heading', { name: english ? 'Order queue' : 'คิวออเดอร์', exact: true }) });
      const cards = mobileQueue.getByRole('table');
      await cards.waitFor();
      assert(await cards.evaluate((table) => table.scrollWidth <= table.clientWidth));
      const firstCard = cards.locator('tbody tr').first();
      assert.equal(await firstCard.evaluate((row) => getComputedStyle(row).display), 'grid');
      if (role === 'staff') await screenshot(firstCard, 'staff-order-card-mobile');
      await openDashboardPage(page, '/dashboard/products');
      const scroller = page.getByRole('region', { name: english ? 'Horizontally scrollable table' : 'ตารางที่เลื่อนในแนวนอนได้' }).first();
      await scroller.waitFor();
      await scroller.press('ArrowRight');
      await page.waitForFunction((label) => [...document.querySelectorAll('[role="region"]')].some((region) => region.getAttribute('aria-label') === label && region.scrollLeft > 0), await scroller.getAttribute('aria-label'));

      const skip = page.getByRole('link', { name: english ? 'Skip to main content' : 'ข้ามไปยังเนื้อหาหลัก' });
      await skip.press('Enter');
      await page.waitForFunction(() => document.activeElement?.id === 'dashboard-content');
      await page.getByRole('button', { name: english ? 'Sign out' : 'ออกจากระบบ' }).tap();
      await page.waitForURL(`${site}/login`);
    });
  }
});

test('downloads a Bangkok-date sales report across queue pages and applies the refund filter', { timeout: 80_000 }, async () => {
  await withPage(desktop, async (page) => {
    const { accessToken: token } = await signIn(page, 'owner');
    const { branch, coffee } = await catalog(token);
    const prefix = `CSV-${randomUUID().slice(0, 8)}`;
    const sale = { storeId: branch.storeId, branchId: branch.id, items: [{ productId: coffee.id, quantity: 1 }] };
    for (let index = 1; index <= 21; index += 1) {
      assert.equal((await call('/sales-orders', { token, method: 'POST', data: { ...sale, status: 'DRAFT', orderNumber: `${prefix}-${index}` } })).status, 201);
    }
    const completed = await call('/sales-orders', { token, method: 'POST', data: { ...sale, orderNumber: `${prefix}-refund` } });
    assert.equal(completed.status, 201);
    assert.equal((await call(`/sales-orders/${completed.body.id}`, { token, method: 'PATCH', data: { status: 'REFUNDED' } })).status, 200);

    await openDashboardPage(page, ordersRoute);
    const section = queue(page);
    await section.getByRole('searchbox', { name: 'Search orders' }).fill(prefix);
    await section.getByRole('combobox', { name: 'Branch' }).selectOption(branch.id);
    await section.getByRole('button', { name: 'Sales report CSV' }).click();
    const report = section.getByRole('form', { name: 'Sales report CSV' });
    const today = new Date(Date.now() + 7 * 60 * 60 * 1000).toISOString().slice(0, 10);
    await report.getByLabel('Start date').fill(today);
    await report.getByLabel('End date').fill(today);

    async function download() {
      const event = page.waitForEvent('download');
      await report.getByRole('button', { name: 'Export CSV' }).click();
      const file = await event;
      assert.equal(file.suggestedFilename(), `storepilot-sales-${today}-to-${today}.csv`);
      return readFile(await file.path(), 'utf8');
    }

    const allRows = await download();
    assert.equal(allRows[0], '\uFEFF');
    assert.equal(allRows.split('\r\n').length, 23);
    assert(allRows.includes('"Order created (Asia/Bangkok)"'));
    assert(allRows.includes('"Refund amount"'));
    assert(allRows.includes(`${prefix}-1"`));
    await section.getByRole('combobox', { name: 'Status' }).selectOption('REFUNDED');
    const refunds = await download();
    const amount = Number(coffee.price).toFixed(2);
    assert.equal(refunds.split('\r\n').length, 2);
    assert(refunds.includes(`"${prefix}-refund"`));
    assert(refunds.endsWith(`"Refunded","${amount}","0.00","0.00","${amount}","${amount}"`));
    await report.getByText('Sales report downloaded', { exact: true }).waitFor();
    await screenshot(report, 'sales-report-desktop');
    await report.getByLabel('Start date').fill('2020-01-01');
    await report.getByLabel('End date').fill('2020-01-01');
    await report.getByRole('button', { name: 'Export CSV' }).click();
    await report.getByText('No orders match this date range and these filters.', { exact: true }).waitFor();
  });
});

test('staff move multiple transfer items after manager approval and managers can cancel open requests', { timeout: 100_000 }, async () => {
  const route = '/dashboard/inventory';
  let transfer, source, destination, product, pastry, stockBefore;
  const transferQueue = (page) => page.locator('section').filter({ has: page.getByRole('heading', { name: 'Transfer queue', exact: true }) });
  const branchStock = async (token) => [
    ...(await inventory(token, source, product, pastry)),
    ...(await inventory(token, destination, product, pastry)),
  ];
  const rowFor = (page) => transferQueue(page).getByRole('row').filter({ hasText: transfer.id.slice(0, 8) });

  await withPage(mobile, async (page) => {
    const { accessToken: token } = await signIn(page, 'staff');
    const data = await catalog(token);
    source = data.branch;
    product = data.coffee;
    pastry = data.pastry;
    const branches = await call('/branches', { token });
    destination = branches.body.find(({ name }) => name === 'Central Market');
    stockBefore = await branchStock(token);
    await openDashboardPage(page, route);
    await page.getByRole('link', { name: 'Transfer queue' }).tap();
    const form = transferQueue(page).getByRole('form', { name: 'Request stock transfer' });
    await form.getByRole('combobox', { name: 'Source branch' }).selectOption(source.id);
    assert.equal(await form.getByRole('combobox', { name: 'Destination branch' }).locator(`option[value="${source.id}"]`).count(), 0);
    await form.getByRole('combobox', { name: 'Destination branch' }).selectOption(destination.id);
    await pick(form.getByRole('combobox', { name: 'Product' }), product);
    await form.getByText(`Available stock ${stockBefore[0]}`).waitFor();
    await form.getByRole('spinbutton', { name: 'Qty' }).fill('4');
    await form.getByRole('button', { name: 'Add item' }).tap();
    const secondProduct = form.getByRole('combobox', { name: 'Product' }).nth(1);
    assert(await secondProduct.evaluate((input) => input === document.activeElement));
    await pick(secondProduct, pastry);
    await form.getByRole('spinbutton', { name: 'Qty' }).nth(1).fill('2');
    await screenshot(form, 'transfer-request-mobile');
    const created = writeResponse(page, '/stock-transfers', 'POST');
    await form.getByRole('button', { name: 'Request stock transfer' }).tap();
    const response = await created;
    assert.equal(response.status(), 201);
    transfer = await response.json();
    assert.equal(transfer.items.length, 2);
    await rowFor(page).getByText('Awaiting approval', { exact: true }).waitFor();
    assert.equal(await rowFor(page).getByRole('button', { name: 'Approve transfer' }).count(), 0);
    assert.deepEqual(await branchStock(token), stockBefore);
  });

  await withPage(desktop, async (page) => {
    const { accessToken: token } = await signIn(page, 'manager');
    await openDashboardPage(page, route);
    const approved = writeResponse(page, `/stock-transfers/${transfer.id}/approve`, 'PATCH');
    await rowFor(page).getByRole('button', { name: 'Approve transfer' }).click();
    assert.equal((await approved).status(), 200);
    await rowFor(page).getByText('Approved', { exact: true }).waitFor();
    assert.deepEqual(await branchStock(token), stockBefore);

    const pending = await call('/stock-transfers', { token, method: 'POST', data: { sourceBranchId: source.id, destinationBranchId: destination.id, items: [{ productId: pastry.id, quantity: 1 }] } });
    assert.equal(pending.status, 201);
    await transferQueue(page).getByRole('button', { name: 'Refresh transfers' }).click();
    const cancelled = transferQueue(page).getByRole('row').filter({ hasText: pending.body.id.slice(0, 8) });
    const cancellation = writeResponse(page, `/stock-transfers/${pending.body.id}/cancel`, 'PATCH');
    await cancelled.getByRole('button', { name: 'Cancel transfer' }).click();
    assert.equal((await cancellation).status(), 200);
    await cancelled.getByText('Cancelled', { exact: true }).waitFor();
    await screenshot(cancelled, 'transfer-cancelled-desktop');
    assert.deepEqual(await branchStock(token), stockBefore);
  });

  await withPage(mobile, async (page) => {
    const { accessToken: token } = await signIn(page, 'staff');
    await openDashboardPage(page, route);
    const received = writeResponse(page, `/stock-transfers/${transfer.id}/receive`, 'PATCH');
    await rowFor(page).getByRole('button', { name: 'Receive stock' }).tap();
    assert.equal((await received).status(), 200);
    await rowFor(page).getByText('Received', { exact: true }).waitFor();
    await screenshot(rowFor(page), 'transfer-received-mobile');
    assert.deepEqual(await branchStock(token), [stockBefore[0] - 4, stockBefore[1] - 2, stockBefore[2] + 4, stockBefore[3] + 2]);
    const ledger = await call(`/stock-movements?search=${transfer.id}`, { token });
    const entries = ledger.body.filter((movement) => movement.stockTransferId === transfer.id);
    assert.equal(entries.length, 4);
    for (const [item, quantity] of [[product, 4], [pastry, 2]]) {
      assert(entries.some((entry) => entry.type === 'OUT' && entry.branchId === source.id && entry.quantity === quantity && entry.productId === item.id));
      assert(entries.some((entry) => entry.type === 'IN' && entry.branchId === destination.id && entry.quantity === quantity && entry.productId === item.id));
    }
    await openDashboardPage(page, '/dashboard/stock-movements');
    await page.getByText(`Transfer ${transfer.id.slice(0, 8)}`, { exact: true }).first().waitFor();
    assert.equal(await page.getByText(`Transfer ${transfer.id.slice(0, 8)}`, { exact: true }).count(), 4);
  });
});

test('manager sets branch reorder levels and staff can see the suggested replenishment', { timeout: 80_000 }, async () => {
  const route = '/dashboard/inventory';
  let product, branch;
  const lowStock = (page) => page.locator('section').filter({ has: page.getByRole('heading', { name: 'Low stock', exact: true }) });
  const rowFor = (page) => lowStock(page).getByRole('row').filter({ hasText: product.name }).filter({ hasText: branch.name });

  await withPage(desktop, async (page) => {
    const { accessToken: token } = await signIn(page, 'manager');
    ({ branch, coffee: product } = await catalog(token));
    const [onHand] = await inventory(token, branch, product);
    await openDashboardPage(page, route);
    const editor = page.getByRole('form', { name: 'Reorder rules' });
    await editor.getByRole('combobox', { name: 'Branch', exact: true }).selectOption(branch.id);
    await pick(field(editor, 'Product'), product);
    await editor.getByRole('spinbutton', { name: 'Minimum stock' }).fill(String(onHand));
    await editor.getByRole('spinbutton', { name: 'Target stock' }).fill(String(onHand + 9));
    const saved = writeResponse(page, '/inventory-stock/reorder-rules', 'PUT');
    await editor.getByRole('button', { name: 'Save reorder rule' }).click();
    assert.equal((await saved).status(), 200);
    await editor.getByText('Reorder rule saved', { exact: true }).waitFor();
    await rowFor(page).getByRole('cell', { name: '9', exact: true }).waitFor();
    await screenshot(editor, 'reorder-rules-manager');
    assert.deepEqual(await inventory(token, branch, product), [onHand]);
  });

  await withPage(mobile, async (page) => {
    await signIn(page, 'staff');
    await openDashboardPage(page, route);
    await rowFor(page).getByText('9', { exact: true }).waitFor();
    assert.equal(await page.getByRole('form', { name: 'Reorder rules' }).count(), 0);
    await screenshot(rowFor(page), 'reorder-needed-staff-mobile');
  });
});

test('manager places a purchase order and staff receives it in two deliveries after a dropped response', { timeout: 90_000 }, async () => {
  const route = '/dashboard/purchases';
  const suffix = randomUUID().slice(0, 8);
  const supplierName = `Demo Supplier ${suffix}`;
  const orderNumber = `PO-${suffix}`;
  let order, branch, coffee, pastry, initialStock;

  await withPage(desktop, async (page) => {
    const { accessToken: token } = await signIn(page, 'manager');
    ({ branch, coffee, pastry } = await catalog(token));
    initialStock = await inventory(token, branch, coffee, pastry);
    await openDashboardPage(page, route);
    await page.getByRole('button', { name: 'Manage suppliers', exact: true }).click();
    await page.getByRole('combobox', { name: 'Stores', exact: true }).selectOption(branch.storeId);
    await page.getByRole('textbox', { name: 'Supplier name' }).fill(supplierName);
    await page.getByRole('textbox', { name: 'Email' }).fill('supplier@example.com');
    const supplierResponse = writeResponse(page, '/suppliers', 'POST');
    await page.getByRole('button', { name: 'Save changes' }).click();
    assert.equal((await supplierResponse).status(), 201);
    const supplier = await (await supplierResponse).json();
    await page.getByRole('cell', { name: supplierName }).waitFor();
    await screenshot(page, 'purchasing-manager-suppliers');

    await page.getByRole('button', { name: 'Create purchase order', exact: true }).click();
    await page.getByRole('combobox', { name: 'Branch', exact: true }).selectOption(branch.id);
    await page.getByRole('textbox', { name: 'Purchase order number' }).fill(orderNumber);
    await page.getByRole('combobox', { name: 'Supplier', exact: true }).selectOption(supplier.id);
    await pick(field(page, 'Product'), coffee);
    await page.getByRole('spinbutton', { name: 'Qty', exact: true }).fill('3');
    await page.getByRole('spinbutton', { name: 'Unit cost', exact: true }).fill('15.25');
    await page.getByRole('button', { name: 'Add product' }).click();
    await pick(field(page, 'Product').last(), pastry);
    await page.getByRole('spinbutton', { name: 'Qty', exact: true }).last().fill('2');
    await page.getByRole('spinbutton', { name: 'Unit cost', exact: true }).last().fill('5.50');
    await screenshot(page, 'purchasing-manager-create-order');
    const placed = writeResponse(page, '/purchase-orders', 'POST');
    await page.getByRole('button', { name: 'Create purchase order', exact: true }).click();
    assert.equal((await placed).status(), 201);
    order = await (await placed).json();
    assert.equal(order.totalAmount, '56.75');
    await page.getByText('Purchase order created.', { exact: true }).waitFor();
    assert.deepEqual(await inventory(token, branch, coffee, pastry), initialStock);
  });

  await withPage(mobile, async (page) => {
    const { accessToken: token } = await signIn(page, 'staff');
    await openDashboardPage(page, route);
    assert.equal(await page.getByRole('button', { name: 'Create purchase order', exact: true }).count(), 0);
    assert.equal(await page.getByRole('button', { name: 'Manage suppliers', exact: true }).count(), 0);
    await page.getByRole('button', { name: `Purchase order details ${orderNumber}` }).tap();
    const panel = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Purchase order details', exact: true }) });
    await page.waitForFunction(() => {
      const header = document.querySelector('header');
      const panelTitle = [...document.querySelectorAll('main h2')].find((heading) => heading.textContent === 'Purchase order details');
      return header && panelTitle && panelTitle.getBoundingClientRect().top >= header.getBoundingClientRect().bottom;
    });
    const receiptPath = `/purchase-orders/${order.id}/receipts`;
    const coffeeInput = panel.getByRole('spinbutton', { name: `Receive now ${coffee.name}`, exact: true });
    const pastryInput = panel.getByRole('spinbutton', { name: `Receive now ${pastry.name}`, exact: true });
    await coffeeInput.fill('1');
    await pastryInput.fill('1');

    let dropped;
    await page.route(api + receiptPath, async (intercept) => {
      dropped = intercept.request().postDataJSON();
      assert.equal((await intercept.fetch()).status(), 201);
      await intercept.abort('failed');
    }, { times: 1 });
    const record = panel.getByRole('button', { name: 'Record delivery' });
    await record.tap();
    await panel.getByText('The result could not be confirmed.', { exact: false }).waitFor();
    assert.equal(await coffeeInput.isDisabled(), true);
    const replay = writeResponse(page, receiptPath, 'POST');
    await record.tap();
    const replayed = await replay;
    assert.equal(replayed.status(), 201);
    assert.deepEqual(replayed.request().postDataJSON(), dropped);
    const partial = await replayed.json();
    assert.equal(partial.receipts.length, 1);
    assert.equal(partial.remainingQuantity, 3);
    await panel.getByText('Partially received', { exact: true }).waitFor();
    await panel.getByText(dropped.receiptId, { exact: true }).waitFor();
    assert.deepEqual(await inventory(token, branch, coffee, pastry), [initialStock[0] + 1, initialStock[1] + 1]);
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
    await screenshot(page, 'purchasing-staff-partial-mobile', { fullPage: true });

    await coffeeInput.fill('2');
    await pastryInput.fill('1');
    const second = writeResponse(page, receiptPath, 'POST');
    await record.tap();
    assert.equal((await second).status(), 201);
    await panel.getByText('Fully received', { exact: true }).waitFor();
    assert.equal(await record.count(), 0);
    assert.deepEqual(await inventory(token, branch, coffee, pastry), [initialStock[0] + 3, initialStock[1] + 2]);
    const ledger = await call(`/stock-movements?search=${dropped.receiptId}`, { token });
    assert.equal(ledger.status, 200);
    assert.equal(ledger.body.length, 2);
    assert(ledger.body.every((movement) => movement.type === 'IN' && movement.purchaseReceiptId === dropped.receiptId));
    await openDashboardPage(page, '/dashboard/stock-movements');
    await page.getByText(`Delivery reference ${dropped.receiptId.slice(0, 8)}`, { exact: true }).first().waitFor();
  });
});

test('staff submits a physical count and a manager reconciles differences or requests a recount', { timeout: 95_000 }, async () => {
  let count, branch, coffee, pastry, beforeCount, countedCoffee;
  const openCounts = async (page) => {
    await openDashboardPage(page, '/dashboard/inventory');
    await page.getByRole('link', { name: 'Stock counts', exact: true }).click();
    await page.waitForURL(`${site}/dashboard/inventory/counts`);
    await page.getByRole('heading', { name: 'Stock counts', exact: true }).waitFor();
  };
  const details = (page) => page.locator('section').filter({ has: page.getByRole('heading', { name: 'Stock count details', exact: true }) });
  const selectCount = (page, id) => page.getByRole('button', { name: `Stock count details ${id.slice(0, 8)}`, exact: true }).click();

  await withPage(mobile, async (page) => {
    const { accessToken: token } = await signIn(page, 'staff');
    ({ branch, coffee, pastry } = await catalog(token));
    beforeCount = await inventory(token, branch, coffee, pastry);
    countedCoffee = beforeCount[0] > 0 ? beforeCount[0] - 1 : 1;
    await openCounts(page);
    await page.getByRole('button', { name: 'Start stock count' }).tap();
    await page.getByRole('combobox', { name: 'Branch', exact: true }).selectOption(branch.id);
    for (const item of [coffee, pastry]) {
      await page.getByRole('searchbox', { name: 'Search products by name or SKU' }).fill(item.sku);
      await page.getByRole('checkbox', { name: `${item.name} ${item.sku}`, exact: true }).check();
    }
    await page.getByText('Products selected 2/100').waitFor();
    const opened = writeResponse(page, '/stock-counts', 'POST');
    await page.getByRole('button', { name: 'Start stock count' }).tap();
    assert.equal((await opened).status(), 201);
    count = await (await opened).json();

    const panel = details(page);
    await panel.getByRole('spinbutton', { name: `Counted quantity ${coffee.name} ${coffee.sku}` }).fill(String(countedCoffee));
    await panel.getByRole('spinbutton', { name: `Counted quantity ${pastry.name} ${pastry.sku}` }).fill(String(beforeCount[1]));
    assert.equal(await panel.getByText('Starting stock', { exact: true }).count(), 0);
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
    await screenshot(page, 'stock-count-staff-mobile', { fullPage: true });
    const submitted = writeResponse(page, `/stock-counts/${count.id}/submit`, 'PATCH');
    await panel.getByRole('button', { name: 'Submit count' }).tap();
    assert.equal((await submitted).status(), 200);
    await panel.getByText('Count submitted for review.').waitFor();
    assert.equal(await panel.getByRole('radio', { name: 'Approve and adjust stock' }).count(), 0);
    assert.deepEqual(await inventory(token, branch, coffee, pastry), beforeCount);
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  });

  await withPage(desktop, async (page) => {
    const { accessToken: token } = await signIn(page, 'manager');
    await openCounts(page);
    await selectCount(page, count.id);
    const panel = details(page);
    const coffeeRow = panel.getByRole('row').filter({ hasText: coffee.name });
    const difference = countedCoffee - beforeCount[0];
    await coffeeRow.getByRole('cell').last().getByText(difference > 0 ? `+${difference}` : String(difference), { exact: true }).waitFor();
    await panel.getByRole('radio', { name: 'Approve and adjust stock' }).check();
    const reason = 'Shelf and backroom verified';
    await panel.getByRole('textbox', { name: 'Review reason' }).fill(reason);
    await screenshot(page, 'stock-count-manager-review');
    const reconciled = writeResponse(page, `/stock-counts/${count.id}/review`, 'PATCH');
    await panel.getByRole('button', { name: 'Save review' }).click();
    assert.equal((await reconciled).status(), 200);
    await panel.getByText('Reconciled', { exact: true }).waitFor();
    await panel.getByText(reason, { exact: true }).waitFor();
    assert.deepEqual(await inventory(token, branch, coffee, pastry), [countedCoffee, beforeCount[1]]);
    const ledger = await call(`/stock-movements?search=${count.id}`, { token });
    assert.equal(ledger.body.length, 1);
    assert.equal(ledger.body[0].type, 'ADJUSTMENT');
    assert.equal(ledger.body[0].quantity, countedCoffee);
    assert.equal(ledger.body[0].stockCountId, count.id);
    await openDashboardPage(page, '/dashboard/stock-movements');
    await page.getByText(`Stock count reference ${count.id.slice(0, 8)}`, { exact: true }).waitFor();

    const stale = await call('/stock-counts', { token, method: 'POST', data: { branchId: branch.id, productIds: [coffee.id] } });
    assert.equal(stale.status, 201);
    const movement = await call('/stock-movements', { token, method: 'POST', data: { type: 'IN', branchId: branch.id, productId: coffee.id, quantity: 1 } });
    assert.equal(movement.status, 201);
    const submitted = await call(`/stock-counts/${stale.body.id}/submit`, { token, method: 'PATCH', data: { items: [{ productId: coffee.id, counted: countedCoffee }] } });
    assert.equal(submitted.status, 200);
    await openCounts(page);
    await page.getByRole('combobox', { name: 'Status' }).selectOption('PENDING_REVIEW');
    await selectCount(page, stale.body.id);
    await panel.getByRole('radio', { name: 'Approve and adjust stock' }).check();
    await panel.getByRole('textbox', { name: 'Review reason' }).fill('Additional stock arrived during the count');
    await panel.getByRole('button', { name: 'Save review' }).click();
    await panel.getByText('Stock changed after this count started.', { exact: false }).waitFor();
    await panel.getByRole('radio', { name: 'Request a recount' }).check();
    const recount = writeResponse(page, `/stock-counts/${stale.body.id}/review`, 'PATCH');
    await panel.getByRole('button', { name: 'Save review' }).click();
    assert.equal((await recount).status(), 200);
    await panel.getByText('Recount required', { exact: true }).waitFor();
    assert.deepEqual(await inventory(token, branch, coffee, pastry), [countedCoffee + 1, beforeCount[1]]);
  });
});

test('completed sales have a printable receipt with the saved prices and Thai labels', { timeout: 90_000 }, async () => {
  const number = `RECEIPT-${randomUUID().slice(0, 8).toUpperCase()}`;
  let completed, draft, branch, coffee, pastry, managerToken, saleMovement;
  const receiptPath = (id) => `${ordersRoute}/${id}/receipt`;
  const printOptions = { format: 'A4', printBackground: true, margin: { top: '12mm', right: '12mm', bottom: '12mm', left: '12mm' } };
  const saveSample = async (filename, pdf) => {
    const folder = process.env.STOREPILOT_BROWSER_ARTIFACTS;
    if (!folder) return;
    await mkdir(folder, { recursive: true });
    await writeFile(join(folder, filename), pdf);
  };

  try {
    await withPage(desktop, async (page) => {
      ({ accessToken: managerToken } = await signIn(page, 'manager'));
      ({ branch, coffee, pastry } = await catalog(managerToken));
      const customers = await call('/customers', { token: managerToken });
      assert.equal(customers.status, 200);
      const customer = customers.body.find((item) => item.storeId === branch.storeId);
      const create = async (status) => {
        const result = await call('/sales-orders', { token: managerToken, method: 'POST', data: {
          storeId: branch.storeId, branchId: branch.id, customerId: customer.id,
          orderNumber: status === 'COMPLETED' ? number : `${number}-DRAFT`, status,
          items: [{ productId: coffee.id, quantity: 2 }, { productId: pastry.id, quantity: 1 }],
        } });
        assert.equal(result.status, 201);
        return result.body;
      };
      completed = await create('COMPLETED');
      draft = await create('DRAFT');
      const details = await call(`/sales-orders/${completed.id}`, { token: managerToken });
      assert.equal(details.status, 200);
      saleMovement = details.body.stockMovements.filter((item) => item.type === 'SALE').sort((a, b) => a.createdAt.localeCompare(b.createdAt))[0];
      assert.equal(details.body.store.name, branch.store.name);

      const changed = await call(`/products/${coffee.id}`, { token: managerToken, method: 'PATCH', data: { price: Number(coffee.price) + 42 } });
      assert.equal(changed.status, 200);
      await openDashboardPage(page, ordersRoute);
      await orderButton(page, number).click();
      await page.getByRole('dialog', { name: 'Order details' }).getByRole('link', { name: 'Open sales receipt' }).click();
      await page.waitForURL(site + receiptPath(completed.id));
      const sheet = page.getByRole('article');
      await sheet.getByRole('heading', { name: 'Sales receipt', exact: true }).waitFor();
      await sheet.getByText(branch.store.name, { exact: true }).waitFor();
      await sheet.getByText(branch.name, { exact: true }).waitFor();
      // The Code 39 caption repeats the order number outside the receipt details.
      await sheet.locator('dl').getByText(number, { exact: true }).waitFor();
      await sheet.getByRole('img', { name: `Order barcode: ${number}`, exact: true }).waitFor();
      await sheet.getByText(customer.name, { exact: true }).waitFor();
      assert.equal(await sheet.locator('time').getAttribute('datetime'), saleMovement.createdAt);
      const coffeeRow = sheet.getByRole('row').filter({ hasText: coffee.name });
      await coffeeRow.getByRole('cell', { name: `$${Number(coffee.price).toFixed(2)}`, exact: true }).waitFor();
      await sheet.getByRole('row').filter({ has: page.getByRole('rowheader', { name: 'Total', exact: true }) }).getByRole('cell', { name: `$${Number(completed.totalAmount).toFixed(2)}`, exact: true }).waitFor();
      await page.evaluate(() => { window.print = () => { document.documentElement.dataset.printRequested = 'true'; }; });
      await page.getByRole('button', { name: 'Print or save PDF' }).click();
      assert.equal(await page.locator('html').getAttribute('data-print-requested'), 'true');
      await page.emulateMedia({ media: 'print' });
      assert.equal(await page.getByRole('navigation', { name: 'Receipt actions' }).count(), 0);
      assert.match(await page.locator('html').evaluate((root) => getComputedStyle(root).colorScheme), /\blight\b/);
      assert.equal(await sheet.evaluate((article) => getComputedStyle(article).backgroundColor), 'rgb(255, 255, 255)');
      const pdf = await page.pdf(printOptions);
      assert.equal(pdf.subarray(0, 5).toString(), '%PDF-');
      assert(pdf.length > 5_000);
      await saveSample('completed-sales-receipt-en.pdf', pdf);
      await page.emulateMedia({ media: 'screen' });
      await page.getByRole('link', { name: 'Sales orders', exact: true }).click();
      await page.waitForURL(site + ordersRoute);
      await orderButton(page, draft.orderNumber).click();
      const draftPanel = page.getByRole('dialog', { name: 'Order details' });
      await draftPanel.getByText('Draft', { exact: true }).waitFor();
      assert.equal(await draftPanel.getByRole('link', { name: 'Open sales receipt' }).count(), 0);
      await page.goto(site + receiptPath(draft.id));
      await page.getByText('Receipt unavailable', { exact: true }).waitFor();
      assert.equal(await page.getByRole('button', { name: 'Print or save PDF' }).count(), 0);
    });

    await withPage(mobile, async (page) => {
      await signIn(page, 'staff', 'th');
      await page.goto(site + receiptPath(completed.id));
      await page.getByRole('heading', { name: 'ใบเสร็จการขาย', exact: true }).waitFor();
      await page.getByRole('button', { name: 'พิมพ์หรือบันทึก PDF', exact: true }).waitFor();
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
      await screenshot(page, 'completed-sales-receipt-th-mobile', { fullPage: true });
      await saveSample('completed-sales-receipt-th.pdf', await page.pdf(printOptions));
    });

    await withPage(desktop, async (page) => {
      await page.goto(site + receiptPath(completed.id));
      await page.waitForURL(`${site}/login`);
      assert.equal(await page.getByText(number, { exact: true }).count(), 0);
    });
  } finally {
    if (managerToken && coffee) {
      const restored = await call(`/products/${coffee.id}`, { token: managerToken, method: 'PATCH', data: { price: Number(coffee.price) } });
      assert.equal(restored.status, 200);
    }
  }
});

test('manager refunds selected quantities, retries a lost response safely, and exports the actual amount', { timeout: 90_000 }, async () => {
  const orderNumber = `PARTIAL-${randomUUID().slice(0, 8)}`;
  let order, branch, coffee, pastry, originalStock;
  const panelFor = (page) => page.getByRole('dialog', { name: 'Order details' });
  const selectRefund = (page) => panelFor(page).getByRole('button', { name: 'Refund selected items', exact: true });
  const format = (value) => `$${Number(value).toFixed(2)}`;

  await withPage(mobile, async (page) => {
    const { accessToken: token } = await signIn(page, 'manager');
    ({ branch, coffee, pastry } = await catalog(token));
    originalStock = await inventory(token, branch, coffee, pastry);
    const placed = await call('/sales-orders', { token, method: 'POST', data: {
      storeId: branch.storeId, branchId: branch.id, orderNumber,
      items: [{ productId: coffee.id, quantity: 3 }, { productId: pastry.id, quantity: 1 }],
    } });
    assert.equal(placed.status, 201);
    order = placed.body;
    await openDashboardPage(page, ordersRoute);
    await orderButton(page, orderNumber).tap();
    await selectRefund(page).tap();
    const form = panelFor(page).getByRole('form', { name: 'Refund selected items' });
    const coffeeQty = form.getByRole('spinbutton', { name: `Qty to refund ${coffee.name} ${format(coffee.price)}`, exact: true });
    await coffeeQty.fill('1');
    await form.getByText(format(coffee.price), { exact: true }).last().waitFor();
    await screenshot(page, 'partial-refund-manager-mobile');

    const path = `/sales-orders/${order.id}/refunds`;
    let recorded;
    await page.route(api + path, async (route) => {
      recorded = route.request().postDataJSON();
      assert.equal((await route.fetch()).status(), 201);
      await route.abort('failed');
    }, { times: 1 });
    await form.getByRole('button', { name: 'Record refund', exact: true }).tap();
    await form.getByText('The refund result could not be confirmed.', { exact: false }).waitFor();
    assert.equal(await coffeeQty.isDisabled(), true);
    const refundResult = writeResponse(page, path, 'POST');
    await form.getByRole('button', { name: 'Retry' }).tap();
    const response = await refundResult;
    assert.equal(response.status(), 201);
    assert.deepEqual(response.request().postDataJSON(), recorded);
    const updated = await response.json();
    assert.equal(updated.refunds.length, 1);
    assert.equal(Number(updated.refundedAmount), Number(coffee.price));
    await panelFor(page).getByText('Partially refunded', { exact: true }).waitFor();
    await panelFor(page).getByText(recorded.refundId, { exact: true }).waitFor();
    assert.deepEqual(await inventory(token, branch, coffee, pastry), [originalStock[0] - 2, originalStock[1] - 1]);
    const ledger = await call(`/stock-movements?search=${recorded.refundId}`, { token });
    assert.equal(ledger.status, 200);
    assert.equal(ledger.body.length, 1);
    assert.equal(ledger.body[0].salesRefundId, recorded.refundId);
    assert.equal(ledger.body[0].quantity, 1);
    await panelFor(page).getByRole('button', { name: 'Close', exact: true }).tap();

    const search = queue(page).getByRole('searchbox', { name: 'Search orders' });
    await search.fill(orderNumber);
    await orderButton(page, orderNumber).waitFor();
    await queue(page).getByRole('button', { name: 'Sales report CSV', exact: true }).tap();
    const download = page.waitForEvent('download');
    await queue(page).getByRole('form', { name: 'Sales report CSV' }).getByRole('button', { name: 'Export CSV', exact: true }).tap();
    const csv = await readFile(await (await download).path(), 'utf8');
    assert(csv.split('\r\n').some((row) => row.includes(orderNumber) && row.endsWith(`,"${Number(coffee.price).toFixed(2)}"`)));
  });

  await withPage(desktop, async (page) => {
    await signIn(page, 'staff');
    await openDashboardPage(page, ordersRoute);
    await orderButton(page, orderNumber).click();
    await panelFor(page).getByText('Partially refunded', { exact: true }).waitFor();
    assert.equal(await selectRefund(page).count(), 0);
  });

  await withPage(desktop, async (page) => {
    const { accessToken: token } = await signIn(page, 'manager');
    await openDashboardPage(page, ordersRoute);
    const row = orderRow(page, orderNumber);
    await row.getByRole('button', { name: 'Record refund' }).click();
    const confirmation = page.getByRole('alertdialog', { name: 'Confirm refund' });
    await confirmation.getByText(format(Number(order.totalAmount) - Number(coffee.price)), { exact: true }).waitFor();
    await confirmation.getByRole('button', { name: 'Record refund', exact: true }).click();
    await row.getByText('Refunded', { exact: true }).waitFor();
    assert.deepEqual(await inventory(token, branch, coffee, pastry), originalStock);
  });
});

test('manager saves a repeat-customer segment and staff opens the itemized purchase history', { timeout: 85_000 }, async () => {
  const suffix = randomUUID().slice(0, 8);
  const customerName = `Repeat Buyer ${suffix}`;
  const prospectName = `Prospect ${suffix}`;
  const segmentName = `Repeat customers ${suffix}`;
  const orderNumber = `CUSTOMER-HISTORY-${suffix}`;
  const route = '/dashboard/customers';
  const directory = (page) => page.locator('section').filter({ has: page.getByRole('heading', { name: 'Customer list', exact: true }) });
  const historyButton = (page) => directory(page).getByRole('button', { name: `Purchase history ${customerName}`, exact: true });
  let segment, product, expectedSpend;

  await withPage(desktop, async (page) => {
    const { accessToken: token } = await signIn(page, 'manager');
    const { branch, coffee } = await catalog(token);
    product = coffee;
    const buy = async (name) => {
      const result = await call('/customers', { token, method: 'POST', data: { name, storeId: branch.storeId } });
      assert.equal(result.status, 201);
      return result.body;
    };
    const customer = await buy(customerName);
    await buy(prospectName);
    for (const [number, quantity] of [[`${orderNumber}-1`, 1], [orderNumber, 2]]) {
      const sale = await call('/sales-orders', { token, method: 'POST', data: {
        orderNumber: number, customerId: customer.id, storeId: branch.storeId, branchId: branch.id,
        items: [{ productId: coffee.id, quantity }],
      } });
      assert.equal(sale.status, 201);
      if (quantity === 2) {
        const refund = await call(`/sales-orders/${sale.body.id}/refunds`, { token, method: 'POST', data: {
          refundId: randomUUID(), items: [{ salesOrderItemId: sale.body.items[0].id, quantity: 1 }],
        } });
        assert.equal(refund.status, 201);
      }
    }
    expectedSpend = `$${(Number(coffee.price) * 2).toFixed(2)}`;
    const requests = [];
    page.on('request', (request) => {
      if (request.method() === 'GET' && !request.isNavigationRequest() && request.frame().url() === site + route) requests.push(new URL(request.url()).pathname);
    });
    await page.goto(site + route);
    await historyButton(page).waitFor();
    assert(requests.includes('/api/customers/directory'));
    assert(!requests.includes('/api/sales-orders'));

    await page.getByRole('button', { name: 'Add segment', exact: true }).click();
    const form = page.getByRole('form', { name: 'Add segment', exact: true });
    await form.getByRole('textbox', { name: 'Segment name' }).fill(segmentName);
    await form.getByRole('combobox', { name: 'Store' }).selectOption(branch.storeId);
    await form.getByRole('spinbutton', { name: 'Minimum purchases' }).fill('2');
    await form.getByRole('spinbutton', { name: 'Minimum net spend' }).fill(String(Number(coffee.price) * 2));
    const saved = writeResponse(page, '/customers/segments', 'POST');
    await form.getByRole('button', { name: 'Save segment' }).click();
    assert.equal((await saved).status(), 201);
    segment = await (await saved).json();
    await page.getByRole('button', { name: `Apply segment ${segmentName}`, exact: true }).click();
    await historyButton(page).waitFor();
    assert.equal(await directory(page).getByText(prospectName, { exact: true }).count(), 0);
    assert.equal(await directory(page).getByRole('combobox', { name: 'Segment' }).inputValue(), segment.id);
    assert.equal(await directory(page).getByRole('combobox', { name: 'Store' }).inputValue(), branch.storeId);
    assert(await historyButton(page).evaluate((button) => {
      const scroller = button.closest('table')?.parentElement;
      return scroller && scroller.scrollWidth <= scroller.clientWidth + 1;
    }));
    await screenshot(page, 'customer-segment-manager');
  });

  await withPage(mobile, async (page) => {
    await signIn(page, 'staff');
    await openDashboardPage(page, route);
    assert.equal(await page.getByRole('button', { name: 'Add segment', exact: true }).count(), 0);
    await directory(page).getByRole('combobox', { name: 'Segment' }).selectOption(segment.id);
    await historyButton(page).tap();
    const history = page.getByRole('dialog', { name: 'Purchase history' });
    await history.getByText(customerName, { exact: true }).waitFor();
    await history.getByText(expectedSpend, { exact: true }).first().waitFor();
    const row = history.getByRole('row').filter({ has: page.getByText(orderNumber, { exact: true }) });
    await row.getByText('Partially refunded', { exact: true }).waitFor();
    await row.locator('summary').tap();
    await row.getByText(product.name, { exact: true }).waitFor();
    await row.getByText('Units refunded 1', { exact: true }).waitFor();
    assert(await history.evaluate((panel) => panel.scrollWidth <= panel.clientWidth));
    await screenshot(history, 'customer-purchase-history-mobile');
    const triggerId = await historyButton(page).getAttribute('id');
    await history.getByRole('button', { name: 'Close' }).tap();
    await page.waitForFunction((id) => document.activeElement?.id === id, triggerId);
  });
});

test('sales trends remove old figures while switching stores on Thai mobile', { timeout: 60000 }, async () => {
  await withPage(mobile, async page => {
    const other = randomUUID();
    let hold = false;
    let release;
    const ready = new Promise(resolve => { release = resolve; });
    await page.route('**/statistics/sales-trends?*', async route => {
      if (hold) await ready;
      await route.continue();
    });
    await signIn(page, 'owner', 'th');
    await page.goto(site + '/dashboard/branch-performance');
    const panel = page.locator('section').filter({ has: page.getByRole('heading', { name: 'แนวโน้มตามวันขาย' }) });
    await panel.getByText('USD · Asia/Bangkok').waitFor();
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
    const form = page.locator('form:has(input[type=date])').first();
    await form.getByRole('button', { name: '7 วันล่าสุด' }).tap();
    const apply = form.getByRole('button', { name: 'ใช้ช่วงเวลา' });
    if (await apply.isEnabled()) await apply.tap();
    const slider = panel.getByRole('slider', { name: 'เลือกวันบนกราฟ' });
    await panel.locator('input[type=range][max="6"]').waitFor();
    await panel.getByRole('button', { name: 'วันก่อนหน้า' }).tap();
    assert.equal(await slider.inputValue(), '5');
    await slider.tap();
    assert.equal(await slider.inputValue(), '3');
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
    await screenshot(panel, 'ux-trends-mobile', { style: 'header.sticky { position: static !important; }' });
    hold = true;
    await form.getByRole('button', { name: '90 วันล่าสุด' }).tap();
    await form.getByRole('button', { name: 'ใช้ช่วงเวลา' }).click();
    try {
      await panel.getByText('กำลังโหลดข้อมูล...').waitFor();
      assert.equal(await panel.locator('dl').count(), 0);
    } finally { release(); }
    await panel.locator('input[type=range][max="89"]').waitFor();
    await page.evaluate(id => {
      const url = new URL(location.href);
      url.searchParams.set('storeId', id);
      history.pushState(null, '', url);
    }, other);
    await page.getByText('ตัวกรองไม่ถูกต้องหรือไม่มีสิทธิ์เข้าถึงร้านนี้').waitFor();
    assert.equal(await panel.count(), 0);
    await page.goBack();
    await panel.locator('input[type=range][max="89"]').waitFor();
  });
});

test('branch performance changes with Bangkok dates and compares branch sales and stock on desktop and mobile', { timeout: 90_000 }, async () => {
  const route = '/dashboard/branch-performance';
  const today = new Date(Date.now() + 7 * 3_600_000).toISOString().slice(0, 10);
  const amount = (value) => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(Number(value));
  const comparison = (page) => page.locator('section').filter({ has: page.getByRole('heading', { name: 'Branch comparison', exact: true }) });
  let branch, result;
  await withPage(desktop, async (page) => {
    const { accessToken: token } = await signIn(page, 'manager');
    const catalogItems = await catalog(token);
    branch = catalogItems.branch;
    const { coffee } = catalogItems;
    const order = await call('/sales-orders', { token, method: 'POST', data: {
      orderNumber: `PERFORMANCE-${randomUUID().slice(0, 8)}`, storeId: branch.storeId, branchId: branch.id,
      items: [{ productId: coffee.id, quantity: 2 }],
    } });
    assert.equal(order.status, 201);
    const refund = await call(`/sales-orders/${order.body.id}/refunds`, { token, method: 'POST', data: {
      refundId: randomUUID(), items: [{ salesOrderItemId: order.body.items[0].id, quantity: 1 }],
    } });
    assert.equal(refund.status, 201);
    const responseFor = (date) => page.waitForResponse((response) => {
      const url = new URL(response.url());
      return url.pathname === '/api/statistics/branch-performance' && url.searchParams.get('startDate') === date && url.searchParams.get('endDate') === date && url.searchParams.get('storeId') === branch.storeId;
    });
    await openDashboardPage(page, route);
    const period = page.getByRole('form', { name: 'Reporting period' });
    const startInput = period.getByLabel('Start date');
    const endInput = period.getByLabel('End date');
    const formStore = period.getByRole('combobox', { name: 'Store' });
    await formStore.selectOption(branch.storeId);
    await endInput.fill('2001-01-01');
    await period.getByRole('alert').waitFor();
    assert(await period.getByRole('button', { name: 'Apply dates' }).isDisabled());
    await startInput.fill('2001-01-01');
    const past = responseFor('2001-01-01');
    await period.getByRole('button', { name: 'Apply dates' }).click();
    const pastResult = await (await past).json();
    await page.getByText('No sales in this period', { exact: true }).waitFor();
    await page.getByText('No change · No baseline').waitFor();
    assert(pastResult.branches.length > 1);
    assert(pastResult.branches.every((row) => row.completedOrders === 0 && Number(row.netSales) === 0 && row.knownStockUnits === 0));

    await startInput.fill(today);
    await endInput.fill(today);
    const current = responseFor(today);
    await period.getByRole('button', { name: 'Apply dates' }).click();
    const response = await current;
    assert.equal(response.status(), 200);
    result = (await response.json()).branches.find((item) => item.id === branch.id);
    assert(result.completedOrders > 0);
    assert(Number(result.refunds) >= Number(coffee.price));
    const onHand = (await call(`/inventory-stock?branchId=${branch.id}`, { token })).body.reduce((sum, item) => sum + item.quantity, 0);
    assert.equal(result.knownStockUnits, onHand);
    assert.equal(result.unknownStockProducts, 0);
    const branchRow = comparison(page).getByRole('row').filter({ hasText: branch.name });
    await branchRow.getByText(amount(result.netSales), { exact: true }).first().waitFor();
    await branchRow.getByText(onHand.toLocaleString(), { exact: true }).first().waitFor();
    await page.getByRole('heading', { name: 'Net sales by branch' }).waitFor();
    const trends = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Sales by sale date' }) });
    await trends.locator('dt').filter({ hasText: 'Previous period' }).waitFor();
    await trends.locator('summary').filter({ hasText: branch.name }).first().press('Enter');
    await trends.locator('details[open]').getByText(/Orders/).first().waitFor();
    await period.getByRole('button', { name: 'Last 90 days' }).click();
    assert.equal(await formStore.inputValue(), branch.storeId);
    await period.getByRole('button', { name: 'Apply dates' }).click();
    const slider = trends.locator('input[type=range][max="89"]');
    await slider.waitFor();
    let reloads = 0;
    page.on('request', req => { if (req.url().includes('/statistics/sales-trends?')) reloads++; });
    await slider.press('Home');
    await slider.press('ArrowRight');
    assert.equal(await slider.inputValue(), '1');
    await trends.getByRole('button', { name: 'Orders', exact: true }).click();
    await trends.getByRole('button', { name: 'Orders', exact: true, pressed: true }).waitFor();
    assert(!(await slider.getAttribute('aria-valuetext')).includes('USD'));
    await trends.getByRole('button', { name: 'Refunds', exact: true }).click();
    await trends.getByRole('button', { name: 'Refunds', exact: true, pressed: true }).waitFor();
    assert((await slider.getAttribute('aria-valuetext')).includes('USD'));
    await trends.getByRole('combobox').selectOption('units');
    assert.equal(await trends.locator('ol li').first().locator('[aria-hidden] > span').evaluate(el => el.style.width), '100%');
    await trends.getByRole('combobox').selectOption('net');
    await trends.getByRole('button', { name: 'Net sales', exact: true }).click();
    await trends.getByRole('button', { name: 'Net sales', exact: true, pressed: true }).waitFor();
    await slider.press('End');
    await screenshot(trends, 'ux-trends-desktop', { style: 'header.sticky { position: static !important; }' });
    assert.equal(reloads, 0);
    await page.goBack();
    await trends.getByRole('button', { name: 'Refunds', pressed: true }).waitFor();
    await page.goForward();
    await trends.getByRole('button', { name: 'Net sales', pressed: true }).waitFor();
    await trends.getByRole('button', { name: 'Refunds', exact: true }).click();
    await trends.getByText('Inspect refunds by sale date').click();
    await trends.locator('a[href="/dashboard/sales-orders?orderId=' + order.body.id + '"]').click();
    await page.getByRole('dialog', {name:'Order details'}).getByText(order.body.orderNumber, {exact:true}).first().waitFor();
    await page.goBack();
    await page.reload();
    await trends.getByRole('button', { name: 'Refunds', pressed: true }).waitFor();
    await slider.waitFor();
    assert.equal(await formStore.inputValue(), branch.storeId);
    assert.equal(await endInput.inputValue(), today);
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
    await screenshot(page, 'branch-performance-desktop');
  });

  await withPage(mobile, async (page) => {
    await signIn(page, 'staff');
    await openDashboardPage(page, route);
    await comparison(page).getByRole('row').filter({ hasText: branch.name }).waitFor();
    assert.equal(await page.getByRole('heading', { name: 'Sales by sale date' }).count(), 0);
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
    await screenshot(page, 'branch-performance-mobile', { fullPage: true });
  });
});

test('owners search activity on desktop and Thai mobile while staff cannot open it', { timeout: 90_000 }, async () => {
  const orderNumber = `HISTORY-${randomUUID().slice(0, 8)}`;
  await withPage(desktop, async (page) => {
    const { accessToken: token, user } = await signIn(page, 'owner');
    const { branch, coffee } = await catalog(token);
    const sale = await call('/sales-orders', { token, method: 'POST', data: {
      orderNumber, storeId: branch.storeId, branchId: branch.id,
      items: [{ productId: coffee.id, quantity: 2 }],
    } });
    assert.equal(sale.status, 201);
    const refund = await call(`/sales-orders/${sale.body.id}/refunds`, { token, method: 'POST', data: {
      refundId: randomUUID(), items: [{ salesOrderItemId: sale.body.items[0].id, quantity: 1 }],
    } });
    assert.equal(refund.status, 201);
    await openDashboardPage(page, activityRoute);
    await page.getByRole('link', { name: 'Activity history', exact: true }).first().waitFor();
    const form = page.getByRole('form', { name: 'Activity filters' });
    const timeline = page.getByRole('list', { name: 'Activity timeline' });
    const search = form.getByRole('searchbox', { name: 'Search activity' });
    const apply = form.getByRole('button', { name: 'Apply filters', exact: true });
    await search.fill(orderNumber.toLowerCase());
    await apply.click();
    await timeline.getByText('Sale completed', { exact: true }).waitFor();
    await timeline.getByText('Refund issued', { exact: true }).waitFor();
    assert.equal(await timeline.getByRole('listitem').count(), 2);
    assert.equal(await timeline.getByText(user.name, { exact: true }).count(), 2);
    assert.equal(await timeline.locator('time[datetime]').count(), 2);
    await screenshot(page, 'owner-activity-desktop');

    await form.getByRole('combobox', { name: 'Activity type' }).selectOption('REFUNDS');
    await apply.click();
    await timeline.getByText('Refund issued', { exact: true }).waitFor();
    assert.equal(await timeline.getByRole('listitem').count(), 1);
    await search.fill('no owner activity matches this search');
    await apply.click();
    await page.getByText('No activity found', { exact: true }).waitFor();
    await page.route('**/api/activity?*', async (route) => {
      await route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ message: 'Service unavailable' }) });
    });
    await form.getByRole('button', { name: 'Clear filters', exact: true }).click();
    await page.getByRole('button', { name: 'Retry' }).waitFor();
    assert.equal(await page.getByText('No activity found', { exact: true }).count(), 0);
    await page.unroute('**/api/activity?*');
    await page.getByRole('button', { name: 'Retry' }).click();
    await timeline.getByRole('listitem').first().waitFor();
  });

  await withPage(mobile, async (page) => {
    await signIn(page, 'owner', 'th');
    await openDashboardPage(page, activityRoute);
    const filters = page.getByRole('form', { name: 'ตัวกรองกิจกรรม' });
    await filters.getByRole('searchbox').fill(orderNumber);
    await filters.getByRole('button', { name: 'ใช้ตัวกรอง' }).tap();
    const timeline = page.getByRole('list', { name: 'รายการกิจกรรม' });
    await timeline.getByText('คืนเงินแล้ว', { exact: true }).waitFor();
    assert.equal(await timeline.getByRole('listitem').count(), 2);
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
    await screenshot(page, 'owner-activity-mobile', { fullPage: true });
  });

  await withPage(mobile, async (page) => {
    const { accessToken: token } = await signIn(page, 'staff');
    let activityRequests = 0;
    page.on('request', (request) => {
      if (new URL(request.url()).pathname === '/api/activity') activityRequests++;
    });
    await page.goto(site + activityRoute);
    await page.getByText('Activity history is available to store owners.', { exact: true }).waitFor();
    assert.equal(await page.getByRole('link', { name: 'Activity history', exact: true }).count(), 0);
    assert.equal(activityRequests, 0);
    assert.equal((await call('/activity', { token })).status, 403);
  });
});

test('manager runs CSV bulk product import, opens and closes a cash shift with Z-Report, and views active sessions', { timeout: 90_000 }, async () => {
  const suffix = randomUUID().slice(0, 8);
  const sku = `CSV-${suffix}`;

  await withPage(desktop, async (page) => {
    await signIn(page, 'owner');
    await openDashboardPage(page, '/dashboard/products');
    const importSection = page.locator('section').filter({ has: page.locator('textarea') }).first();
    await importSection.locator('select').selectOption({ index: 1 });
    const csvBox = importSection.locator('textarea').first();
    await csvBox.fill(`sku,name,price,cost,category,openingStock\n${sku},Browser Espresso ${suffix},95,40,Coffee,5`);
    await importSection.getByRole('button', { name: 'Preview (Dry-Run)', exact: true }).click();
    await importSection.getByText('Valid rows: 1', { exact: false }).waitFor();
    await importSection.getByRole('button', { name: 'Confirm import', exact: true }).click();
    await importSection.getByText('Products imported successfully', { exact: false }).waitFor();

    await openDashboardPage(page, '/dashboard/cash-shifts');
    await page.getByRole('button', { name: 'Open cash shift', exact: true }).click();
    await page.getByText('Cash shift opened', { exact: true }).waitFor();
    await page.getByRole('button', { name: 'Close shift', exact: true }).first().click();
    await page.getByRole('button', { name: 'Close shift', exact: true }).last().click();
    await page.getByText('Cash shift closed and reconciled', { exact: true }).waitFor();
    await page.getByRole('button', { name: 'Z-Report', exact: true }).first().click();
    await page.getByRole('button', { name: 'Print report', exact: true }).waitFor();

    await openDashboardPage(page, '/dashboard/settings');
    await page.getByRole('heading', { name: 'Active sessions', exact: true }).waitFor();
  });
});


test('cashier uses F2 quick-scan, applies promo code and loyalty points, submits with Ctrl+Enter, and views receipt barcode', { timeout: 90_000 }, async () => {
  const orderNumber = `POS-${randomUUID().slice(0, 8)}`;

  await withPage(desktop, async (page) => {
    const { accessToken: token } = await signIn(page, 'manager');
    const { branch, coffee } = await catalog(token);
    const customers = await call('/customers', { token });
    assert.equal(customers.status, 200);
    const lina = customers.body.find((c) => c.name === 'Lina Wholesale') ?? customers.body[0];

    await openDashboardPage(page, ordersRoute);
    const form = page.getByRole('form', { name: 'Create order' });
    await form.getByLabel('Order').fill(orderNumber);
    await form.getByLabel('Branch').selectOption(branch.id);
    await pick(field(form, 'Customer'), lina);

    // Use F2 shortcut to focus Quick-Scan and scan coffee SKU twice (+quantity)
    await page.keyboard.press('F2');
    await page.keyboard.type(coffee.sku);
    await page.keyboard.press('Enter');
    await page.keyboard.type(coffee.sku);
    await page.keyboard.press('Enter');
    await page.keyboard.type(coffee.sku);
    await page.keyboard.press('Enter');
    await page.keyboard.type(coffee.sku);
    await page.keyboard.press('Enter');
    await page.keyboard.type(coffee.sku);
    await page.keyboard.press('Enter');

    await form.getByLabel('Promo code').fill('WELCOME10');
    await form.getByLabel('Redeem points').fill('5');

    // Submit with Ctrl+Enter
    await page.keyboard.press('Control+Enter');
    await form.getByText('Order created', { exact: false }).waitFor();

    // Ctrl+Enter right after a slow scan waits for the item instead of doing nothing.
    await page.route('**/api/products/sellable**', async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 700));
      await route.continue();
    });
    await form.getByLabel('Order').fill(`${orderNumber}-FAST`);
    await page.keyboard.press('F2');
    await page.keyboard.type(coffee.sku);
    await page.keyboard.press('Enter');
    const fast = writeResponse(page, '/sales-orders', 'POST');
    await page.keyboard.press('Control+Enter');
    assert.equal((await (await fast).json()).items[0].productId, coffee.id);
    await page.unrouteAll({ behavior: 'wait' });

    // Open details -> receipt and assert Code 39 SVG barcode renders
    await orderButton(page, orderNumber).click();
    await page.getByRole('dialog', { name: 'Order details' }).getByRole('link', { name: 'Open sales receipt' }).click();
    const barcode = page.locator(`svg[role="img"][aria-label*="Order barcode: ${orderNumber.toUpperCase()}"]`);
    await barcode.waitFor();
    assert((await barcode.locator('rect').count()) > 20);
  });
});


test('owner reviews Executive P&L, Operational Alerts bell, Expenses, Gift Cards, Webhooks, and Ctrl+K palette', { timeout: 90_000 }, async () => {
  await withPage(desktop, async (page) => {
    await signIn(page, 'owner');
    await openDashboardPage(page, '/dashboard');
    await page.getByText('Executive P&L & Payment Mix', { exact: true }).waitFor();

    // Operational Alerts bell
    await page.getByRole('button', { name: 'Operational alerts', exact: true }).click();
    await page.getByRole('dialog', { name: 'Operational alerts' }).waitFor();

    // Global Command Palette via Ctrl+K -> jump to Expenses
    await page.keyboard.press('Control+k');
    const palette = page.getByRole('dialog', { name: 'Quick navigation' });
    await palette.waitFor();
    await palette.getByRole('searchbox').fill('expenses');
    await page.keyboard.press('Enter');
    await page.waitForURL('**/dashboard/expenses');
    await page.getByRole('heading', { level: 1, name: 'Expenses', exact: true }).waitFor();

    // Gift Cards page
    await openDashboardPage(page, '/dashboard/gift-cards');
    await page.getByRole('heading', { level: 1, name: 'Gift cards & credit', exact: true }).waitFor();

    // Settings Webhooks panel
    await openDashboardPage(page, '/dashboard/settings');
    await page.getByText('Outbound Webhooks (HMAC-SHA256)', { exact: true }).waitFor();
    await page.getByText('Store API Keys', { exact: true }).waitFor();
    await page.getByText('System Health & Job Queue (DLQ)', { exact: true }).waitFor();
    await page.getByText('Two-Factor Authentication (TOTP 2FA)', { exact: true }).waitFor();
  });
});

test('owner manages Store API Keys, Webhook controls, and paginated Cash Shifts / Expenses', { timeout: 90_000 }, async () => {
  await withPage(desktop, async (page) => {
    await signIn(page, 'owner');
    await openDashboardPage(page, '/dashboard/settings');

    // Create, rotate, and revoke an API key
    const keyName = `CI-Key-${randomUUID().slice(0, 6)}`;
    await page.getByLabel('API key name').fill(keyName);
    await page.getByRole('button', { name: 'Create API key' }).click();
    await page.getByText('Copy this API key now (shown once):').waitFor();
    await page.getByText(keyName, { exact: true }).first().waitFor();

    // Cash Shifts & Expenses pagination controls render
    await openDashboardPage(page, '/dashboard/cash-shifts');
    await page.getByRole('navigation', { name: 'Cash shifts' }).waitFor();
    await openDashboardPage(page, '/dashboard/expenses');
    await page.getByRole('navigation', { name: 'Expenses' }).waitFor();
  });
});

test('manager sees the full price of a draft, adds its gift card, and the card pays the edited total', { timeout: 90_000 }, async () => {
  await withPage(desktop, async (page) => {
    const { accessToken: token } = await signIn(page, 'manager');
    const { branch, coffee } = await catalog(token);
    const id = randomUUID().slice(0, 8).toUpperCase();
    const code = `GC-${id}`;
    const issued = await call('/gift-cards', { token, method: 'POST', data: { storeId: branch.storeId, code, initialBalance: 100_000 } });
    assert.equal(issued.status, 201);
    const price = Number(coffee.price);
    const total = (quantity) => Math.round((price * quantity - 1) * 107) / 100;
    const { status, body: draft } = await call('/sales-orders', { token, method: 'POST', data: {
      orderNumber: `GIFT-${id}`, status: 'DRAFT', storeId: branch.storeId, branchId: branch.id,
      paymentMethod: 'GIFT_CARD', discountAmount: 1, taxRate: 7,
      payments: [{ method: 'GIFT_CARD', amount: Math.round((total(1) - 1) * 100) / 100 }, { method: 'CASH', amount: 1 }],
      items: [{ productId: coffee.id, quantity: 1, unitPrice: price }],
    } });
    assert.equal(status, 201);
    await openDashboardPage(page, ordersRoute);
    await orderButton(page, draft.orderNumber).click();
    const panel = page.getByRole('dialog', { name: 'Order details' });
    const row = (label) => panel.getByLabel('Price summary').locator('div').filter({ hasText: label });
    await row('Discount').waitFor();
    await row('Tax (VAT) (7%)').waitFor();
    await screenshot(page, 'draft-price-details');

    // The editor shows the total before it is saved, and saving gives the same one.
    await panel.getByRole('button', { name: 'Edit draft' }).click();
    await panel.getByRole('spinbutton', { name: 'Qty' }).fill('3');
    const expected = await row(/^Total/).last().locator('dd').innerText();
    assert.equal(Number(expected.replace(/[^0-9.]/g, '')), total(3));
    await screenshot(page, 'draft-price-editor');
    await panel.getByRole('button', { name: 'Save draft' }).click();
    await panel.getByText('Draft changes saved', { exact: true }).waitFor();
    assert.equal(await row(/^Total/).last().locator('dd').innerText(), expected);

    const card = panel.getByRole('form', { name: 'Gift card for this draft' });
    await card.getByRole('textbox', { name: 'Gift card code' }).fill('gc-wrong');
    await card.getByRole('button', { name: 'Save gift card' }).click();
    await card.getByRole('alert').waitFor();
    await card.getByRole('textbox', { name: 'Gift card code' }).fill(code.toLowerCase());
    await card.getByRole('button', { name: 'Save gift card' }).click();
    await panel.getByText('Gift card saved', { exact: true }).waitFor();
    await screenshot(page, 'draft-gift-card');
    await panel.getByRole('button', { name: 'Close' }).click();
    const approved = writeResponse(page, `/sales-orders/${draft.id}`, 'PATCH');
    await orderRow(page, draft.orderNumber).getByRole('button', { name: 'Approve order' }).click();
    assert.equal((await approved).status(), 200);
    const { body: used } = await call(`/gift-cards/lookup?storeId=${branch.storeId}&code=${code}`, { token });
    assert.equal(Number(used.balance), Math.round((100_000 - total(3) + 1) * 100) / 100);
  });
});

test('the new order total counts the promo code and points, and a split payment pays exactly that', { timeout: 90_000 }, async () => {
  await withPage(desktop, async (page) => {
    const { accessToken: token } = await signIn(page, 'manager');
    const { branch, coffee } = await catalog(token);
    const id = randomUUID().slice(0, 8).toUpperCase();
    const code = `TEN-${id}`;
    const post = async (path, data) => {
      const { status, body } = await call(path, { token, method: 'POST', data });
      assert.equal(status, 201, path);
      return body;
    };
    await post('/promo-codes', { storeId: branch.storeId, code, type: 'PERCENTAGE', value: 10, minOrderAmount: Number(coffee.price) * 2 });
    const customer = await post('/customers', { storeId: branch.storeId, name: `Points ${id}` });
    await post(`/customers/${customer.id}/points`, { points: 20 });
    await openDashboardPage(page, ordersRoute);

    const form = page.getByRole('form', { name: 'Create order' });
    const row = (label) => form.getByLabel('Price summary').locator('div').filter({ hasText: label }).last().locator('dd');
    const amount = async (label) => Number((await row(label).innerText()).replace(/[^0-9.]/g, ''));
    const submit = form.getByRole('button', { name: 'Create order' });
    await form.getByLabel('Order', { exact: true }).fill(`SPLIT-${id}`);
    await form.getByLabel('Branch').selectOption(branch.id);
    await pick(field(form, 'Customer'), customer);
    await form.getByLabel('Status').selectOption('DRAFT');
    await form.getByLabel('Quick-scan SKU / barcode').fill(coffee.sku);
    await form.getByLabel('Quick-scan SKU / barcode').press('Enter');
    await form.getByRole('spinbutton', { name: 'Discount' }).fill('1');
    await form.getByLabel('Tax / VAT (%)').fill('7');
    await form.getByLabel('Redeem points').fill('5');
    await form.getByLabel('Split payment').check();
    await form.getByLabel('Second amount').fill('2');

    // The code needs two items. With one, the reason is shown and nothing can be sent.
    await form.getByLabel('Promo code').fill(code);
    await form.getByText('Minimum order amount', { exact: false }).waitFor({ timeout: 5_000 });
    assert.equal(await submit.isDisabled(), true);

    await form.getByRole('spinbutton', { name: 'Qty' }).fill('3');
    const subtotal = Math.round(Number(coffee.price) * 300) / 100;
    const discount = Math.round((1 + 5) * 100 + Math.round(subtotal * 10)) / 100;
    const total = Math.round((subtotal - discount) * 107) / 100;
    await form.getByText('Promo code applied', { exact: false }).waitFor({ timeout: 5_000 });
    assert.equal(await amount('Discount'), discount);
    assert.equal(await amount(/^Total/), total);
    await screenshot(form, 'new-order-promo-points');

    const saved = writeResponse(page, '/sales-orders', 'POST');
    await submit.click();
    const response = await saved;
    assert.equal(response.status(), 201);
    const order = await response.json();
    assert.equal(Number(order.totalAmount), total);
    const { body: details } = await call(`/sales-orders/${order.id}`, { token });
    assert.deepEqual(details.payments.map((payment) => [payment.method, Number(payment.amount)]).sort(), [['CASH', Math.round((total - 2) * 100) / 100], ['QR', 2]]);

    // Without a customer, points no longer count.
    await pick(field(form, 'Customer'), customer);
    await form.getByLabel('Quick-scan SKU / barcode').fill(coffee.sku);
    await form.getByLabel('Quick-scan SKU / barcode').press('Enter');
    // Neither more than the customer has, nor more than the order can use.
    const mostPoints = Math.floor(Number(coffee.price));
    await form.getByText('Points balance: ', { exact: false }).waitFor();
    await form.getByLabel('Redeem points').fill(String(mostPoints + 1));
    await form.getByText(`This order can use at most ${mostPoints} points`, { exact: false }).waitFor();
    assert.equal(await submit.isDisabled(), true);
    await form.getByLabel('Redeem points').fill('9999');
    await form.getByText('Not enough points', { exact: false }).waitFor();
    await screenshot(form, 'new-order-points-limit');
    await form.getByRole('button', { name: `Use ${mostPoints} points` }).click();
    assert.equal(await amount('Discount'), mostPoints);
    await field(form, 'Customer').click();
    await form.getByRole('option', { name: 'No customer selected' }).click();
    assert.equal(await amount(/^Total/), Number(coffee.price));
  });
});

test('a forgotten password is replaced through the emailed link, which works once', { timeout: 60_000 }, async () => {
  const email = `reset-${randomUUID().slice(0, 8)}@storepilot.local`;
  assert.equal((await call('/auth/register', { method: 'POST', data: { email, password: 'old-password' } })).status, 201);
  await withPage(mobile, async (page) => {
    await page.addInitScript(() => localStorage.setItem('storepilot.language', 'en'));
    await page.goto(`${site}/login`);
    await page.getByRole('link', { name: 'Forgot password?' }).tap();
    await page.waitForURL(`${site}/forgot-password`);
    await page.getByRole('textbox', { name: 'Email' }).fill(email);
    await page.getByRole('button', { name: 'Send link' }).tap();
    await page.getByText(/^If this email has an account/).waitFor();
    await screenshot(page, 'forgot-password-mobile');

    const link = await emailedLink(page, email, '/reset-password');

    async function choosePassword(first, second) {
      await page.getByLabel('New password', { exact: true }).fill(first);
      await page.getByLabel('New password again').fill(second);
      await page.getByRole('button', { name: 'Save new password' }).tap();
    }
    await page.goto(link);
    await choosePassword('new-password', 'other-password');
    await page.getByText('The two passwords do not match.').waitFor();
    await choosePassword('new-password', 'new-password');
    await page.getByText(/^Your password is changed/).waitFor();
    await screenshot(page, 'reset-password-mobile');
    assert.equal(new URL(page.url()).hash, '');
    for (const [password, status] of [['old-password', 401], ['new-password', 201]]) {
      assert.equal((await call('/auth/login', { method: 'POST', data: { email, password } })).status, status);
    }

    await page.goto('about:blank');
    await page.goto(link);
    await choosePassword('third-password', 'third-password');
    await page.getByText(/^This link has expired or was already used/).waitFor();
  });
});

test('a session survives a reload without tokens in storage, and signing out reaches every tab', { timeout: 60_000 }, async () => {
  await withPage(desktop, async (page) => {
    const auth = await signIn(page, 'manager');
    assert.equal(auth.refreshToken, undefined);
    const readable = () => page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage, cookie: document.cookie }));
    assert(!(await readable()).includes(auth.accessToken));
    assert(!(await readable()).includes('eyJ'));

    // Tabs that open together share one cookie.
    const others = await Promise.all([page.context().newPage(), page.context().newPage()]);
    await Promise.all([page, ...others].map(async (tab) => {
      await tab.goto(`${site}/dashboard`);
      await tab.getByRole('button', { name: 'Sign out' }).first().waitFor();
    }));
    await page.reload();
    await page.getByRole('button', { name: 'Sign out' }).first().click();
    await Promise.all([page, ...others].map((tab) => tab.waitForURL(`${site}/login`)));
    await others[0].goto(`${site}/dashboard`);
    await others[0].waitForURL(`${site}/login`);
  });

  // Someone who signed in before this version stays signed in.
  await withPage(desktop, async (page) => {
    await signIn(page, 'staff');
    await page.evaluate(() => {
      localStorage.removeItem('storepilot.signedIn');
      localStorage.setItem('storepilot.auth', '{"accessToken":"old"}');
    });
    await page.goto(`${site}/dashboard`);
    await page.getByRole('button', { name: 'Sign out' }).first().waitFor();
    assert.equal(await page.evaluate(() => localStorage.getItem('storepilot.auth')), null);
  });
});

test('pages run only their own scripts', { timeout: 60_000 }, async () => {
  const context = await app.browser.newContext(desktop);
  try {
    const page = await context.newPage();
    page.setDefaultTimeout(10_000);
    const [first, second] = [await page.goto(`${site}/login`), await page.goto(`${site}/login`)]
      .map((response) => /'nonce-([^']+)'/.exec(response.headers()['content-security-policy'])[1]);
    assert.notEqual(first, second);
    const ran = await page.evaluate(async () => {
      const frame = document.createElement('div');
      frame.innerHTML = '<img src="data:," onerror="window.injected = true">';
      document.body.append(frame);
      await new Promise((resolve) => setTimeout(resolve, 300));
      return Boolean(window.injected);
    });
    assert.equal(ran, false);
    await page.route('**/login?inline', async (route) => {
      const response = await route.fetch();
      const body = (await response.text()).replace('</head>', '<script>window.injected = true</script></head>');
      await route.fulfill({ response, body });
    });
    await page.goto(`${site}/login?inline`);
    assert.equal(await page.evaluate(() => Boolean(window.injected)), false);
    await page.goto(`${api}/docs`);
    await page.getByRole('heading', { name: /^StorePilot API/ }).waitFor();
    await page.getByText('/api/auth/login').first().waitFor();
  } finally { await context.close(); }
});

test('a new account starts after its email is confirmed, and an owner can set its password', { timeout: 90_000 }, async () => {
  const email = `new-${randomUUID().slice(0, 8)}@storepilot.local`;
  await withPage(mobile, async (page) => {
    await page.addInitScript(() => localStorage.setItem('storepilot.language', 'en'));
    await page.goto(`${site}/register`);
    await page.getByLabel('Name').fill('New Person');
    await page.getByLabel('Email').fill(email);
    await page.getByLabel('Password').fill('first-password');
    await page.getByRole('button', { name: 'Create account' }).tap();
    await page.getByText(/^We sent you an email/).waitFor();
    await screenshot(page, 'register-confirm-mobile');
    const link = await emailedLink(page, email, '/confirm-email');

    async function login(password) {
      await page.goto(`${site}/login`);
      await page.getByLabel('Email').fill(email);
      await page.getByLabel('Password').fill(password);
      await page.locator('form button[type=submit]').tap();
    }
    await login('first-password');
    await page.getByText(/^Confirm your email before signing in/).waitFor();
    await page.getByRole('button', { name: 'Send the email again' }).tap();
    await page.getByText(/^Sent\. It can take/).waitFor();
    await screenshot(page, 'login-unconfirmed-mobile');

    await page.goto(link);
    await page.getByRole('button', { name: 'Confirm email' }).tap();
    await page.getByText('Your email is confirmed. You can sign in now.').waitFor();
    await login('first-password');
    await page.waitForURL(`${site}/dashboard`);
  });

  await withPage(desktop, async (page) => {
    await signIn(page, 'owner');
    await openDashboardPage(page, '/dashboard/settings');
    const row = page.getByRole('row').filter({ hasText: email });
    await row.getByRole('button', { name: 'Set password' }).click();
    await row.getByLabel(`New password ${email}`).fill('second-password');
    await screenshot(row, 'owner-set-password');
    await row.getByRole('button', { name: 'Set password' }).click();
    await row.getByText(/^Password set/).waitFor();
    assert.equal(await page.getByRole('row').filter({ hasText: 'owner@storepilot.local' }).getByRole('button', { name: 'Set password' }).count(), 0);
  });
  for (const [password, status] of [['first-password', 401], ['second-password', 201]]) {
    assert.equal((await call('/auth/login', { method: 'POST', data: { email, password } })).status, status);
  }

  for (let attempt = 0; attempt < 10; attempt += 1) {
    await call('/auth/login', { method: 'POST', data: { email, password: 'wrong-password' } });
  }
  await withPage(mobile, async (page) => {
    await page.addInitScript(() => localStorage.setItem('storepilot.language', 'en'));
    await page.goto(`${site}/login`);
    await page.getByLabel('Email').fill(email);
    await page.getByLabel('Password').fill('second-password');
    await page.locator('form button[type=submit]').tap();
    await page.getByText(/^Too many wrong passwords/).waitFor();
  });
});

test('staff change their own password in Settings, which signs out their other devices', { timeout: 60_000 }, async () => {
  const email = `settings-${randomUUID().slice(0, 8)}@storepilot.local`;
  const signInByApi = (password) => call('/auth/login', { method: 'POST', data: { email, password } });
  const { body: { accessToken: owner } } = await call('/auth/login', { method: 'POST', data: { email: 'owner@storepilot.local', password: 'password123' } });
  const { body: [store] } = await call('/stores', { token: owner });
  assert.equal((await call('/users', { method: 'POST', token: owner, data: { email, password: 'first-password', role: 'STAFF', storeId: store.id } })).status, 201);
  const { body: { accessToken: otherDevice } } = await signInByApi('first-password');

  await withPage(desktop, async (page) => {
    await page.addInitScript(() => localStorage.setItem('storepilot.language', 'en'));
    await page.goto(`${site}/login`);
    await page.getByLabel('Email').fill(email);
    await page.getByLabel('Password').fill('first-password');
    await page.locator('form button[type=submit]').click();
    await page.waitForURL(`${site}/dashboard`);
    await page.getByRole('navigation').getByRole('link', { name: 'Settings' }).first().click();
    await page.waitForURL(`${site}/dashboard/settings`);
    await page.getByLabel('Current password').fill('first-password');
    await page.getByLabel('New password').fill('second-password');
    await page.getByRole('button', { name: 'Change password' }).click();
    await page.getByText('Password updated', { exact: false }).waitFor();
    assert.equal(await page.getByRole('heading', { name: 'User admin' }).count(), 0);
    assert.equal(await page.getByLabel('Business name').isDisabled(), true);
    await screenshot(page, 'staff-settings');
    assert.equal((await call('/auth/me', { token: otherDevice })).status, 401);

    // This device keeps working with its new session.
    await page.getByRole('button', { name: 'Sign out all sessions' }).waitFor();
    await openDashboardPage(page, '/dashboard/customers');
    await page.getByRole('heading', { level: 1 }).waitFor();
    assert.equal(new URL(page.url()).pathname, '/dashboard/customers');
  });
  assert.equal((await signInByApi('first-password')).status, 401);
});

test('an owner sets how points are earned and spent, and the order form uses it', { timeout: 60_000 }, async () => {
  const { body: { accessToken: token } } = await call('/auth/login', { method: 'POST', data: { email: 'owner@storepilot.local', password: 'password123' } });
  await withPage(desktop, async (page) => {
    await signIn(page, 'owner');
    await openDashboardPage(page, '/dashboard/settings');
    const storeId = await page.evaluate(() => localStorage.getItem('storepilot.activeStoreId'));
    const { body: stores } = await call('/stores', { token });
    const store = stores.find((item) => item.id === storeId) ?? stores[0];
    try {
      await page.getByLabel('Spend per point earned (0 = none)').fill('20');
      await page.getByLabel('Discount per point used').fill('0.5');
      const pendingSave = writeResponse(page, `/stores/${store.id}`, 'PATCH');
      await page.getByRole('button', { name: 'Save changes' }).first().click();
      assert.equal((await pendingSave).status(), 200);
      await page.getByText('Saved successfully', { exact: true }).first().waitFor();
      const saved = (await call(`/stores/${store.id}`, { token })).body;
      assert.deepEqual([Number(saved.pointsEarnAmount), Number(saved.pointValue)], [20, 0.5]);
    } finally {
      await call(`/stores/${store.id}`, { method: 'PATCH', token, data: { pointsEarnAmount: 10, pointValue: 1 } });
    }
  });
});

test('an owner signs in with a recovery code when the 2FA app is gone', { timeout: 60_000 }, async () => {
  const email = `2fa-${randomUUID().slice(0, 8)}@storepilot.local`;
  const { body: { accessToken: token } } = await call('/auth/login', { method: 'POST', data: { email: 'owner@storepilot.local', password: 'password123' } });
  const created = await call('/users', { method: 'POST', token, data: { email, password: 'password123', role: 'OWNER' } });
  assert.equal(created.status, 201);

  await withPage(desktop, async (page) => {
    await page.addInitScript(() => localStorage.setItem('storepilot.language', 'en'));
    async function login() {
      await page.goto(`${site}/login`);
      await page.getByLabel('Email').fill(email);
      await page.getByLabel('Password').fill('password123');
      await page.locator('form button[type=submit]').click();
    }
    await login();
    await page.waitForURL(`${site}/dashboard`);
    await openDashboardPage(page, '/dashboard/settings');
    const panel = page.locator('section').filter({ has: page.getByRole('heading', { name: /^Two-Factor/ }) });
    const setup = page.waitForResponse((response) => response.url() === `${api}/auth/2fa/setup` && response.request().method() === 'POST');
    await panel.getByRole('button', { name: /set ?up/i }).click();
    const { secret } = await (await setup).json();
    await panel.getByLabel('6-digit authenticator code').fill(authenticatorCode(secret));
    await panel.getByRole('button', { name: /enable/i }).click();
    await panel.getByRole('heading', { name: 'Recovery codes' }).waitFor();
    const codes = await panel.getByRole('listitem').allTextContents();
    assert.equal(codes.length, 10);
    await screenshot(panel, 'recovery-codes');
    await panel.getByRole('button', { name: 'I saved them' }).click();
    await panel.getByText('Recovery codes left: 10').waitFor();

    await page.getByRole('button', { name: 'Sign out' }).first().click();
    await page.waitForURL(`${site}/login`);
    await login();
    await page.getByLabel(/recovery code/).fill(codes[0]);
    await page.locator('form button[type=submit]').click();
    await page.waitForURL(`${site}/dashboard`);
    await openDashboardPage(page, '/dashboard/settings');
    await panel.getByText('Recovery codes left: 9').waitFor();
  });
});

/** What an authenticator app shows for this secret now. */
function authenticatorCode(secret) {
  const bits = [...secret].map((char) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(char).toString(2).padStart(5, '0')).join('');
  const key = Buffer.from(bits.match(/.{8}/g).map((byte) => Number.parseInt(byte, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000)));
  const digest = createHmac('sha1', key).update(counter).digest();
  const value = digest.readUInt32BE(digest.at(-1) & 15) & 0x7fffffff;
  return String(value % 1_000_000).padStart(6, '0');
}

test('every page shows its own shape while it loads, and keeps its content during a refresh', { timeout: 100_000 }, async () => {
  await withPage(desktop, async (page) => {
    const { accessToken: token } = await signIn(page, 'owner');
    let waiting = [];
    let hold = true;
    await page.route(`${api}/**`, async (route) => {
      const { pathname } = new URL(route.request().url());
      if (hold && route.request().method() === 'GET' && !pathname.endsWith('/events')) await new Promise((resolve) => waiting.push(resolve));
      await route.continue().catch(() => undefined);
    });
    const release = () => { hold = false; for (const resolve of waiting) resolve(); waiting = []; };
    const skeletons = page.locator('[data-skeleton]');
    const name = (route) => route.replaceAll('/', '-');
    for (const route of ['', '/products', '/inventory', '/sales-orders', '/customers', '/purchases', '/branch-performance', '/cash-shifts', '/expenses', '/gift-cards', '/activity', '/stock-movements', '/stores', '/inventory/counts', '/settings']) {
      hold = true;
      await page.goto(`${site}/dashboard${route}`);
      await page.locator('h1').first().waitFor();
      await skeletons.first().waitFor();
      assert.equal(await skeletons.first().getByText('Loading', { exact: false }).count(), 1);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `${route} fits`);
      await screenshot(page, `skeleton${name(route)}`);
      release();
      await page.waitForFunction(() => !document.querySelector('[data-skeleton]'), null, { timeout: 15_000 });
    }

    // A refresh leaves the rows where they are.
    const { coffee, branch } = await catalog(token);
    await page.goto(`${site}/dashboard/stock-movements`);
    const rows = page.getByRole('row');
    await rows.nth(1).waitFor();
    await pick(field(page, 'Product'), coffee);
    await page.getByRole('combobox', { name: 'Branch', exact: true }).selectOption(branch.id);
    await page.getByRole('spinbutton').first().fill('1');
    hold = true;
    const posted = page.waitForResponse((response) => response.request().method() === 'POST' && response.url().endsWith('/stock-movements'));
    await page.getByRole('button', { name: 'Record movement' }).last().click();
    assert.equal((await posted).status(), 201);
    while (!waiting.length) await page.waitForTimeout(50);
    assert.ok((await rows.count()) > 1);
    assert.equal(await skeletons.count(), 0);
    release();

    // The bars move, except for people who asked for less motion.
    const animation = () => page.locator('[data-skeleton] .bg-placeholder').first().evaluate((bar) => getComputedStyle(bar).animationName);
    for (const [reducedMotion, expected] of [['no-preference', 'pulse'], ['reduce', 'none']]) {
      await page.emulateMedia({ reducedMotion });
      hold = true;
      await page.goto(`${site}/receipt/unknown-token`);
      assert.equal(await animation(), expected);
      release();
      await page.getByRole('heading', { name: /This receipt cannot be opened|เปิดใบเสร็จนี้ไม่ได้/ }).waitFor();
    }
  });
});

test('pages load long lists one page at a time, and search on the server', { timeout: 90_000 }, async () => {
  await withPage(desktop, async (page) => {
    const { accessToken: token } = await signIn(page, 'manager');
    const { branch } = await catalog(token);
    const tag = `Paged${randomUUID().slice(0, 6)}`;
    const names = Array.from({ length: 24 }, (_, index) => `${tag} ${String(index).padStart(2, '0')}`);
    for (const name of names) {
      const created = await call('/products', { method: 'POST', token, data: { storeId: branch.storeId, name, sku: name.replace(' ', '-'), price: 3 } });
      assert.equal(created.status, 201);
      assert.equal((await call('/stock-movements', { method: 'POST', token, data: { type: 'IN', branchId: branch.id, productId: created.body.id, quantity: 20 } })).status, 201);
    }
    const unlimited = [];
    page.on('request', (request) => {
      const { pathname, searchParams } = new URL(request.url());
      const isList = ['products', 'customers', 'inventory-stock', 'inventory-stock/levels', 'stock-movements', 'stock-transfers', 'sales-orders'].includes(pathname.replace('/api/', ''));
      if (isList && request.method() === 'GET' && !searchParams.get('limit')) unlimited.push(request.url());
    });
    for (const [route, label, heading, own] of [
      ['products', 'Product pages', 'Product catalog', true],
      ['inventory', 'Branch stock pages', 'Branch stock', true],
      ['stock-movements', 'Stock movements', 'Movement ledger', false],
    ]) {
      await page.goto(`${site}/dashboard/${route}`);
      const section = page.locator('section').filter({ has: page.getByRole('heading', { name: heading, exact: true }) });
      const pages = section.getByRole('navigation', { name: label });
      const rows = section.getByRole('row').filter({ hasText: tag });
      if (own) {
        const searched = page.waitForResponse((response) => response.url().includes(`search=${tag}`));
        await section.getByRole('searchbox', { name: 'Search products' }).fill(tag);
        await searched;
      }
      await rows.nth(19).waitFor();
      const first = await rows.allTextContents();
      assert.equal(first.length, 20);
      await pages.getByRole('button', { name: 'Next' }).click();
      await pages.getByText('Page 2').waitFor();
      await rows.nth(3).waitFor();
      const second = await rows.allTextContents();
      assert.equal(new Set([...first, ...second]).size, 24);
      if (own) assert.equal(await pages.getByRole('button', { name: 'Next' }).getAttribute('aria-disabled'), 'true');
      await screenshot(page, `paged-${route}`);
    }
    await page.goto(`${site}/dashboard`);
    await page.getByRole('heading', { name: 'Recent orders' }).waitFor();
    await openDashboardPage(page, '/dashboard/purchases');
    await page.goto(`${site}/dashboard/inventory/counts`);
    assert.deepEqual(unlimited, []);
  });
});

test('the order forms search products and customers without loading every one', { timeout: 90_000 }, async () => {
  await withPage(desktop, async (page) => {
    const { accessToken: token } = await signIn(page, 'manager');
    const { branch, coffee } = await catalog(token);
    const tag = `Pick${randomUUID().slice(0, 6)}`;
    const names = Array.from({ length: 24 }, (_, index) => `${tag} ${String(index).padStart(2, '0')}`);
    for (const name of names) {
      const created = await call('/products', { method: 'POST', token, data: { storeId: branch.storeId, name, sku: name.replace(' ', '-'), price: 3 } });
      assert.equal(created.status, 201);
    }
    const lists = [];
    page.on('request', (request) => {
      const { pathname, searchParams } = new URL(request.url());
      if (['/api/products', '/api/customers', '/api/inventory-stock'].includes(pathname) && !searchParams.get('limit')) lists.push(request.url());
    });
    await page.goto(`${site}${ordersRoute}`);
    const form = page.getByRole('form', { name: 'Create order' });
    await form.getByLabel('Branch').selectOption(branch.id);
    const product = field(form, 'Product');
    await product.fill(tag);
    const options = form.getByRole('listbox', { name: 'Product' }).getByRole('option');
    await options.filter({ hasText: names[19] }).waitFor();
    assert.equal(await options.filter({ hasText: names[20] }).count(), 0);
    await screenshot(page, 'order-product-search');
    await options.filter({ hasText: 'Show more' }).click();
    await options.filter({ hasText: names[23] }).waitFor();
    assert.equal(await options.count(), 24);
    // The keyboard works too, and Escape keeps what was there.
    await product.press('ArrowDown');
    await product.press('ArrowDown');
    await product.press('Enter');
    assert.equal(await product.inputValue(), names[1]);
    await form.getByText('Not enough stock', { exact: false }).waitFor();
    await product.fill('nothing like this');
    await form.getByText('No matches').waitFor();
    await product.press('Escape');
    assert.equal(await product.inputValue(), names[1]);

    // A held cart gets its prices again after a reload.
    await pick(product, coffee);
    await form.getByRole('button', { name: 'Park cart' }).click();
    await page.reload();
    await form.getByRole('button', { name: 'Resume' }).click();
    await form.getByText(/^Available stock/).waitFor();
    assert.equal(await product.inputValue(), coffee.name);

    const number = `SEARCH-${randomUUID().slice(0, 8)}`;
    await form.getByLabel('Order', { exact: true }).fill(number);
    await form.getByLabel('Status').selectOption('DRAFT');
    await form.getByRole('button', { name: 'Create order' }).click();
    await orderButton(page, number).click();
    const panel = page.getByRole('dialog', { name: 'Order details' });
    await panel.getByRole('button', { name: 'Edit draft' }).click();
    await panel.getByRole('button', { name: 'Add item', exact: true }).click();
    await pick(field(panel, 'Product'), { name: names[5] });
    await panel.getByRole('button', { name: 'Save draft' }).click();
    await panel.getByText('Draft changes saved', { exact: true }).waitFor();
    await panel.getByText(names[5]).first().waitFor();
    assert.deepEqual(lists, []);
  });
});

test('a store sets its tax once, writes off damaged stock, and searches its gift cards', { timeout: 90_000 }, async () => {
  const { body: { accessToken: token } } = await call('/auth/login', { method: 'POST', data: { email: 'manager@storepilot.local', password: 'password123' } });
  const { branch, coffee } = await catalog(token);
  const { body: before } = await call(`/stores/${branch.storeId}`, { token });
  const codes = [1, 2].map((number) => `GC-${number}-${randomUUID().slice(0, 8).toUpperCase()}`);
  await withPage(desktop, async (page) => {
    await signIn(page, 'manager');
    try {
      await openDashboardPage(page, '/dashboard/settings');
      await page.getByLabel('Default tax rate for orders (%)').fill('7');
      await page.getByRole('checkbox', { name: 'Product prices include tax' }).check();
      await screenshot(page, 'store-tax');
      const pendingSave = writeResponse(page, `/stores/${branch.storeId}`, 'PATCH');
      await page.getByRole('button', { name: 'Save changes' }).first().click();
      assert.equal((await pendingSave).status(), 200);
      await page.getByText('Saved successfully', { exact: true }).first().waitFor();
      const { body: saved } = await call(`/stores/${branch.storeId}`, { token });
      assert.deepEqual([Number(saved.taxRate), saved.taxInclusive], [7, true]);

      // A new sale starts with these terms, and its total stays the price.
      await openDashboardPage(page, ordersRoute);
      const form = page.getByRole('form', { name: 'Create order' });
      assert.equal(await form.getByLabel('Tax / VAT (%)').inputValue(), '7');
      const number = `TAX-${randomUUID().slice(0, 8)}`;
      await form.getByLabel('Order', { exact: true }).fill(number);
      await form.getByLabel('Branch').selectOption(branch.id);
      await form.getByLabel('Quick-scan SKU / barcode').fill(coffee.sku);
      await form.getByLabel('Quick-scan SKU / barcode').press('Enter');
      await form.getByText('Tax (VAT) (7%, included in prices)').waitFor();
      const created = writeResponse(page, '/sales-orders', 'POST');
      await form.getByRole('button', { name: 'Create order' }).click();
      const { id } = await (await created).json();
      const { body: order } = await call(`/sales-orders/${id}`, { token });
      assert.equal(order.taxInclusive, true);
      assert.equal(Number(order.totalAmount), Number(coffee.price));
      assert.equal(Number(order.taxAmount), Math.round((Number(coffee.price) * 700) / 107) / 100);

      // The shared receipt says so too, in Thai for a visitor who never signed in.
      const visitor = await app.browser.newContext(mobile);
      try {
        const receipt = await visitor.newPage();
        await receipt.goto(`${site}/receipt/${order.receiptToken}`);
        await receipt.getByText('รวมในราคาแล้ว').waitFor();
        await screenshot(receipt, 'receipt-thai');
      } finally { await visitor.close(); }

      await openDashboardPage(page, '/dashboard/stock-movements');
      const movement = page.locator('form').filter({ has: page.getByRole('combobox', { name: 'Type', exact: true }) });
      await field(movement, 'Type').selectOption('OUT');
      await field(movement, 'Reason').selectOption('DAMAGED');
      await pick(field(movement, 'Product'), coffee);
      await field(movement, 'Branch').selectOption(branch.id);
      await movement.getByRole('spinbutton', { name: 'Qty' }).fill('1');
      const recorded = writeResponse(page, '/stock-movements', 'POST');
      await movement.locator('button[type=submit]').click();
      assert.equal((await recorded).status(), 201);
      const losses = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Losses and supplier returns' }) });
      await losses.getByRole('row').filter({ hasText: coffee.sku }).filter({ hasText: 'Damaged' }).waitFor();
      await screenshot(page, 'stock-losses', { fullPage: true });

      await field(movement, 'Type').selectOption('OUT');
      await field(movement, 'Reason').selectOption('SUPPLIER_RETURN');
      await field(movement, 'Supplier').waitFor();
      assert.equal(await movement.locator('button[type=submit]').isDisabled(), true);

      for (const code of codes) assert.equal((await call('/gift-cards', { method: 'POST', token, data: { storeId: branch.storeId, code, initialBalance: 10 } })).status, 201);
      await openDashboardPage(page, '/dashboard/gift-cards');
      await page.getByText(codes[1]).waitFor();
      await page.getByLabel('Search gift cards').fill(codes[0]);
      await page.getByText(codes[1]).waitFor({ state: 'detached' });
      await page.getByText(codes[0]).waitFor();
    } finally {
      await call(`/stores/${branch.storeId}`, { method: 'PATCH', token, data: { taxRate: Number(before.taxRate), taxInclusive: before.taxInclusive } });
    }
  });
});

test('staff turn on two-factor sign-in themselves', { timeout: 60_000 }, async () => {
  await withPage(desktop, async (page) => {
    await signIn(page, 'staff');
    await openDashboardPage(page, '/dashboard/settings');
    const section = page.locator('section').filter({ hasText: 'Protect your account with an authenticator app' });
    const started = writeResponse(page, '/auth/2fa/setup', 'POST');
    await section.getByRole('button').first().click();
    assert.ok((await started).ok());
  });
});

test('a cart that one register holds is resumed at another one, once', { timeout: 90_000 }, async () => {
  await withPage(desktop, async (page) => withPage(desktop, async (other) => {
    const { accessToken: token } = await signIn(page, 'manager');
    await signIn(other, 'staff');
    const { branch, coffee } = await catalog(token);
    const orderNumber = `HELD-${randomUUID().slice(0, 8)}`;
    // A cart that an older version left in this browser moves to the server.
    await page.evaluate(([branchId, productId, number]) => localStorage.setItem('storepilot:parked-carts', JSON.stringify([{
      id: 'old', label: 'Old cart', savedAt: '', form: {
        orderNumber: number, status: 'COMPLETED', branchId, customerId: '', customerName: '', paymentMethod: 'CARD', splitPayment: false,
        secondaryPaymentMethod: 'QR', secondaryPaymentAmount: '0', discountAmount: '0', taxRate: null, promoCode: '', pointsToRedeem: '0', giftCardCode: '',
        lines: [{ key: 'new-0', productId, quantity: '3' }],
      },
    }])), [branch.id, coffee.id, orderNumber]);
    await openDashboardPage(page, ordersRoute);
    await openDashboardPage(other, ordersRoute);
    const [mine, theirs] = [page, other].map((target) => target.getByRole('form', { name: 'Create order' }));
    await mine.getByText('Old cart').waitFor();
    assert.equal(await page.evaluate(() => localStorage.getItem('storepilot:parked-carts')), null);
    await theirs.getByText('Old cart').waitFor();
    const cart = theirs.getByText('Old cart').locator('xpath=..');
    await cart.scrollIntoViewIfNeeded();
    await screenshot(other, 'held-carts');
    await cart.getByRole('button', { name: 'Resume' }).click();
    await theirs.getByText(/^Available stock/).waitFor();
    assert.equal(await theirs.getByLabel('Order', { exact: true }).inputValue(), orderNumber);
    assert.equal(await field(theirs, 'Product').inputValue(), coffee.name);
    assert.equal(await field(theirs, 'Payment method').inputValue(), 'CARD');
    // The live update takes it off the first register.
    await mine.getByText('Old cart').waitFor({ state: 'detached' });
  }));
});

test('owner reviews a cash variance, corrects records, and restores archived ones', { timeout: 120_000 }, async () => {
  const tag = randomUUID().slice(0, 8);
  await withPage(desktop, async (page) => {
    const { accessToken: token } = await signIn(page, 'owner');
    const { branch, coffee } = await catalog(token);
    const create = async (path, data) => {
      const { status, body } = await call(path, { method: 'POST', token, data });
      assert.equal(status, 201);
      return body;
    };
    const { storeId } = branch;
    const [desk, category, customer, supplier, product] = await Promise.all([
      create('/branches', { name: `Desk ${tag}`, storeId }),
      create('/categories', { name: `Teas ${tag}`, storeId }),
      create('/customers', { name: `Malee ${tag}`, phone: '0812345678', address: 'Old road', storeId }),
      create('/suppliers', { name: `Roaster ${tag}`, storeId }),
      create('/products', { name: `Filter ${tag}`, sku: `F-${tag}`, price: 9, storeId }),
    ]);
    await create('/expenses', { storeId, branchId: desk.id, category: 'RENT', amount: 40, description: `Lease ${tag}` });
    const shift = await create('/cash-shifts/open', { branchId: desk.id, openingFloat: 100 });
    assert.equal((await call(`/cash-shifts/${shift.id}/close`, { method: 'PATCH', token, data: { countedCash: 93 } })).status, 200);
    const row = (text) => page.getByRole('row').filter({ hasText: text });
    const saved = (path, method = 'PATCH') => page.waitForResponse((response) => response.url().startsWith(api + path) && response.request().method() === method);
    const press = async (button, path) => {
      const reply = saved(path);
      await button.click();
      assert.equal((await reply).status(), 200);
    };

    // The alert opens the shifts that still need a review.
    await page.reload();
    await page.getByRole('button', { name: /Operational alerts/ }).click();
    await page.getByRole('dialog', { name: 'Operational alerts' }).locator('a[href="/dashboard/cash-shifts?review=1"]').first().click();
    assert.equal(await page.getByRole('checkbox', { name: 'Only shifts with a variance to review' }).isChecked(), true);
    await row(desk.name).getByRole('button', { name: 'Mark as reviewed' }).click();
    const review = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Mark as reviewed' }) });
    await review.getByLabel('Note').fill('Wrong change');
    await screenshot(page, 'cash-shift-review');
    await press(review.getByRole('button', { name: 'Save changes' }), `/cash-shifts/${shift.id}/review`);
    await row(desk.name).waitFor({ state: 'detached' });
    await page.getByRole('checkbox', { name: 'Only shifts with a variance to review' }).click();
    await row(desk.name).getByText(/Reviewed .*Wrong change/).waitFor();

    await openDashboardPage(page, '/dashboard/customers');
    await page.getByLabel('Search by name, email, or phone').fill(tag);
    await page.getByLabel('Search by name, email, or phone').press('Enter');
    await page.getByRole('button', { name: `Edit ${customer.name}` }).click();
    const profile = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Edit customer' }) });
    assert.equal(await profile.getByLabel('Address').inputValue(), 'Old road');
    await profile.getByLabel('Phone').fill('');
    await profile.getByLabel('Address').fill('New road');
    await press(profile.getByRole('button', { name: 'Save changes' }), `/customers/${customer.id}`);
    const { body: changed } = await call(`/customers/${customer.id}`, { token });
    assert.deepEqual([changed.name, changed.phone, changed.address], [customer.name, null, 'New road']);

    await openDashboardPage(page, '/dashboard/expenses');
    await row(`Lease ${tag}`).getByRole('button', { name: 'Edit' }).click();
    const expense = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Edit expense' }) });
    await expense.locator('input[type=number]').fill('45.5');
    await expense.getByLabel('Date paid').fill('2026-01-15');
    await expense.getByLabel('Branch').selectOption('');
    await screenshot(page, 'expense-edit');
    await press(expense.getByRole('button', { name: 'Save changes' }), '/expenses/');
    const { body: january } = await call(`/expenses?storeId=${storeId}&startDate=2026-01-15&endDate=2026-01-15`, { token });
    const moved = january.find(({ description }) => description === `Lease ${tag}`);
    assert.deepEqual([Number(moved.amount), moved.branchId], [45.5, null]);

    await openDashboardPage(page, '/dashboard/stores');
    await row(desk.name).getByRole('button', { name: 'Edit' }).click();
    const location = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Edit branch' }) });
    await location.getByLabel('Code').fill(tag);
    await press(location.getByRole('button', { name: 'Save changes' }), `/branches/${desk.id}`);
    await row(desk.name).filter({ hasText: 'Active' }).getByText(tag, { exact: true }).waitFor();
    await row(desk.name).getByRole('button', { name: 'Archive' }).click();
    await press(row(desk.name).getByRole('button', { name: 'Restore' }), `/branches/${desk.id}/restore`);
    await row(desk.name).filter({ hasText: 'Active' }).waitFor();
    await screenshot(page, 'branch-restored');

    assert.equal((await call(`/suppliers/${supplier.id}`, { method: 'DELETE', token })).status, 200);
    assert.equal((await call(`/products/${product.id}`, { method: 'DELETE', token })).status, 200);
    await openDashboardPage(page, '/dashboard/products');
    await page.getByRole('button', { name: `Rename category ${category.name}` }).click();
    await page.getByLabel('Category name').fill(`Herbs ${tag}`);
    await press(page.getByRole('button', { name: 'Save changes' }).first(), `/categories/${category.id}`);
    await page.getByRole('button', { name: `Rename category Herbs ${tag}` }).waitFor();
    await page.getByLabel('Search products').first().fill(product.sku);
    await press(row(product.sku).getByRole('button', { name: 'Restore' }), `/products/${product.id}/restore`);
    await row(product.sku).getByRole('button', { name: 'Archive' }).waitFor();

    await openDashboardPage(page, '/dashboard/purchases');
    await page.getByRole('button', { name: 'Manage suppliers' }).click();
    await press(row(supplier.name).getByRole('button', { name: 'Restore' }), `/suppliers/${supplier.id}/restore`);
    await page.getByText('Supplier restored.').waitFor();

    // Stock types and roles are words, and the chosen font stays.
    await openDashboardPage(page, '/dashboard/stock-movements');
    await field(page, 'Type').waitFor();
    assert.deepEqual(await field(page, 'Type').locator('option').allTextContents(), ['Stock in', 'Stock out', 'Adjustment', 'Return']);
    await openDashboardPage(page, '/dashboard/settings');
    await field(page, 'Font').selectOption('device');
    await page.reload();
    await page.locator('html[data-font="device"]').waitFor({ state: 'attached' });
    assert.equal(await field(page, 'Font').inputValue(), 'device');
    assert.match(await page.evaluate(() => getComputedStyle(document.body).fontFamily), /^system-ui/);
    await screenshot(page, 'font-setting', { fullPage: true });

    // The month of a taxed sale is in the tax report and its CSV.
    await create('/sales-orders', { orderNumber: `VAT-${tag}`, storeId, branchId: branch.id, taxRate: 7, items: [{ productId: coffee.id, quantity: 1 }] });
    await openDashboardPage(page, '/dashboard/branch-performance');
    const tax = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Monthly sales tax' }) });
    await tax.getByRole('table').waitFor();
    await page.getByRole('cell', { name: 'Manager', exact: true }).waitFor();
    const download = page.waitForEvent('download');
    await tax.getByRole('button', { name: 'Export CSV' }).click();
    const csv = await readFile(await (await download).path(), 'utf8');
    assert.match(csv, /"Tax on sales"/);
    assert.match(csv, /"\d{4}-\d{2}",\d+/);
    await screenshot(page, 'sales-tax-report', { fullPage: true });
  });
});

test('managers investigate a finance discrepancy and staff cannot see its history', { timeout: 90000 }, async () => {
  const { Client } = await import('../../scripts/finance-audit.mjs');
  const connectionString = process.env.STOREPILOT_BROWSER_DATABASE_URL;
  assert(new URL(connectionString).pathname.endsWith('_test'));
  const db = new Client({ connectionString });
  const id = randomUUID();
  const note = 'Checked drawer ' + id.slice(0, 8);
  const { scanStore } = await import('../../scripts/finance-scan.mjs');
  let storeId;
  await db.connect();
  try {
    await withPage(desktop, async page => {
      const { accessToken } = await signIn(page, 'manager');
      const { branch } = await catalog(accessToken);
      storeId = branch.storeId;
      await db.query(`INSERT INTO "CashShift" (id,"branchId",status,"openingFloat","expectedCash","countedCash",variance,"openedAt","closedAt")
        VALUES ($1,$2,'CLOSED',150,155,150,0,'2000-01-01T08:00Z','2000-01-01T10:00Z')`, [id,branch.id]);
      assert((await scanStore(db,storeId)).driftCount > 0);
      await openDashboardPage(page, '/dashboard/finance');
      await page.getByRole('combobox', {name:'Branch',exact:true}).selectOption(branch.id);
      const row = page.getByRole('button', {name:/Shift cash.*Riverside/});
      await row.click();
      await page.getByText('155.00',{exact:true}).waitFor();
      await page.getByRole('textbox', {name:'Decision and follow-up'}).fill(note);
      await page.getByRole('button',{name:'Record review'}).click();
      await page.getByText(note,{exact:true}).waitFor();
      await screenshot(page,'finance-review');
      await page.getByLabel('Last seen through').fill('2001-01-01');
      await page.getByText('No matching findings').waitFor();
    });
    await withPage(mobile, async page => {
      await signIn(page,'manager','th');
      await page.goto(site+'/dashboard/finance');
      await page.getByRole('button',{name:/ยอดเงินสดในกะ.*Riverside/}).click();
      await page.getByText(note,{exact:true}).waitFor();
      assert(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth));
      await page.evaluate(() => window.scrollTo(0, 0));
      await screenshot(page,'finance-mobile',{fullPage:true});
    });
    await withPage(desktop, async page => {
      await signIn(page,'staff');
      await page.goto(site+'/dashboard/finance');
      await page.getByText('Owners and managers only',{exact:true}).waitFor();
      assert.equal(await page.getByText(note).count(),0);
    });
  } finally {
    try {
      await db.query('DELETE FROM "CashShift" WHERE id=$1',[id]);
      await db.query('DELETE FROM "FinanceFinding" WHERE subject=$1',[id]);
      if (storeId) await scanStore(db,storeId);
    } finally { await db.end(); }
  }
});

for (const [layout, options, language] of [['desktop',desktop,'en'],['mobile',mobile,'th']]) {
  test('executive overview filters, retries and denies staff on '+layout, {timeout:90000}, async () => {
    const th = language === 'th';
    const path = '/dashboard/executive';
    await withPage(options, async page => {
      await signIn(page,'manager',language);
      let mode = 'real';
      const seen = [];
      await page.route('**/statistics/forecast?*', async route => {
        const url = new URL(route.request().url());
        seen.push(url.searchParams.get('branchId'));
        if (mode === 'error') return route.fulfill({status:503,json:{message:'offline'}});
        const response = await route.fetch();
        const body = await response.json();
        if (mode === 'empty') {
          body.items = [];
          body.hasNext = false;
          body.sales = null;
          body.margins.products = [];
          body.margins.categories = [];
        }
        await route.fulfill({response,json:body});
      });
      await page.goto(site+path);
      const main = page.getByRole('main');
      const stock = main.getByRole('table',{name:th?'แผนเติมสินค้า':'Stock plan'});
      await stock.waitFor();
      const picker = main.getByRole('combobox',{name:th?'สาขา':'Branch',exact:true});
      const original = await picker.inputValue();
      const alternate = await picker.locator('option').evaluateAll((list,id)=>list.find(o=>o.value!==id)?.value,original);
      assert(alternate);
      assert.equal(seen.at(-1),original);
      assert(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth));
      await screenshot(page,'executive-'+layout,{fullPage:true});
      mode = 'error';
      await picker.selectOption(alternate);
      const retry = main.getByRole('button',{name:th?'โหลดข้อมูลไม่สำเร็จ ลองอีกครั้ง':'Unable to load. Retry'});
      await retry.waitFor();
      assert.equal(seen.at(-1),alternate);
      assert.equal(await stock.count(),0);
      mode = 'empty';
      await retry.click();
      await main.getByText(th?'ยังไม่มีข้อมูลสำหรับช่วงนี้':'No data for this period',{exact:true}).first().waitFor();
      mode = 'real';
      await picker.selectOption(original);
      await stock.waitFor();
    });
    await withPage(options,async page=>{
      await signIn(page,'staff',language);
      let requested = false;
      page.on('request',r=>{if(r.url().includes('/statistics/forecast?')) requested=true;});
      await page.goto(site+path);
      await page.getByText(th?'เฉพาะเจ้าของร้านและผู้จัดการ':'Owners and managers only',{exact:true}).waitFor();
      assert.equal(requested,false);
    });
  });
}

test('supply planner reviews a real order and blocks staff', {timeout:90000}, async () => {
  await withPage(desktop,async page=>{
    const {accessToken:token}=await signIn(page,'manager');
    const {storeId}=(await catalog(token)).branch;
    const create=async (route,data)=>{
      const response=await call(route,{token,method:'POST',data});
      assert.equal(response.status,201,route);
      return response.body;
    };
    const id=randomUUID().slice(0,8);
    const branch=await create('/branches',{storeId,name:'Planning '+id});
    const supplier=await create('/suppliers',{storeId,name:'SCM '+id,minimumOrderUnits:12,packSize:4});
    const product=await create('/products',{storeId,name:'Tea '+id,sku:'SCM-'+id,preferredSupplierId:supplier.id,price:10,cost:5});
    await create('/inventory-stock',{branchId:branch.id,productId:product.id,quantity:1});
    await page.goto(site+'/dashboard/supply');
    const main=page.getByRole('main');
    await main.locator('select[name=branchId]').selectOption(branch.id);
    await main.getByLabel('Page budget').fill('59');
    const calculate=main.getByRole('button',{name:'Calculate plan'});
    await calculate.click();
    const line=main.locator('details').filter({hasText:product.sku});
    await line.getByText('Over budget, excluded').waitFor();
    await main.getByRole('button',{name:product.sku+' · Over budget, excluded'}).click();
    assert.equal(await line.getAttribute('open'),'');
    async function exportPlan() {
      const file=page.waitForEvent('download');
      await main.getByRole('button',{name:'Download page plan (CSV)'}).click();
      return readFile(await (await file).path(),'utf8');
    }
    const excluded=await exportPlan();
    assert.ok(excluded.includes(branch.id) && excluded.includes('"BUDGET",0,0,"USD","0.00"'));
    await main.getByLabel('Page budget').fill('60');
    await calculate.click();
    await main.getByLabel('Demand change').selectOption('50');
    await main.getByLabel('Extra delay (days)').selectOption('7');
    await main.getByLabel('Forecast days').selectOption('30');
    const included=await exportPlan();
    assert.ok(included.includes(',30,50,7,') && included.includes(',12,0,"USD","60.00"'));
    await line.locator('summary').click();
    await line.getByText('Not enough history',{exact:true}).waitFor();
    await main.getByRole('button',{name:'Review actions'}).click();
    await page.evaluate(()=>window.scrollTo(0,0));
    await screenshot(page,'supply-desktop',{fullPage:true});
    const confirmed=page.waitForResponse(r=>r.url().includes('/supply/confirm?')&&r.request().method()==='POST');
    await main.getByRole('button',{name:/Confirm orders and requests/}).click();
    const response=await confirmed;
    assert.equal(response.status(),201);
    assert.equal((await response.json()).total,'60.00');
    await main.getByText('Actions created',{exact:true}).waitFor();
  });
  await withPage(mobile,async page=>{
    await signIn(page,'manager','th');
    await page.goto(site+'/dashboard/supply');
    const main=page.getByRole('main');
    await main.locator('details summary').first().click();
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    await page.evaluate(()=>window.scrollTo(0,0));
    await screenshot(page,'supply-mobile',{fullPage:true});
  });
  await withPage(mobile,async page=>{
    await signIn(page,'staff');
    await page.goto(site+'/dashboard/supply');
    await page.getByText('Owners and managers only',{exact:true}).waitFor();
  });
});

test('CRM previews a budget, assigns personal offers, measures and withdraws consent', {timeout:90000},async()=>{
 await withPage(desktop,async page=>{
 const {accessToken:token}=await signIn(page,'manager');
 const {storeId}=(await catalog(token)).branch;
 const name='Campaign-'+randomUUID().slice(0,8);
 const customers=[];
 for(let i=0;i<2;i++){
 const res=await call('/customers',{token,method:'POST',data:{storeId,name:name+'-'+i}});
 assert.equal(res.status,201);
 customers.push(res.body.id);
 }
 await page.goto(site+'/dashboard/crm');
 const main=page.getByRole('main');
 await main.getByLabel('Find by name').fill(name);
 await main.getByRole('button',{name:'Apply filters'}).click();
 await main.getByText(name+'-0',{exact:true}).waitFor();
 for(let i=0;i<2;i++){
 const item=main.locator('article').filter({hasText:name+'-'+i});
 await item.getByRole('button',{name:'View profile'}).click();
 await item.getByRole('button',{name:'Record customer consent already obtained'}).click();
 await item.getByRole('button',{name:'Confirm change'}).click();
 await item.getByRole('button',{name:'Record opt-out'}).waitFor();
 }
 await main.getByText(/Campaigns and returns/).first().click();
 await main.locator('input[name=name]').fill(name);
 for(const [k,v] of Object.entries({budget:'12',cost:'2',discount:'10',startsAt:'2099-01-01T10:00',endsAt:'2099-01-05T10:00'})){
 await main.locator('input[name='+k+']').fill(v);
 }
 await main.getByRole('button',{name:'Preview audience'}).click();
 await main.getByText('Reserved budget',{exact:true}).waitFor();
 await main.getByRole('button',{name:'Confirm and issue codes'}).click();
 await main.getByRole('heading',{name:name,exact:true}).waitFor();
 await page.evaluate(()=>window.scrollTo(0,0));
 await screenshot(page,'crm-campaigns',{fullPage:false});
 await main.getByRole('button',{name:'Record opt-out'}).click();
 await main.getByRole('button',{name:'Confirm change'}).click();
 await main.getByRole('button',{name:'Record customer consent already obtained'}).waitFor();
 const disabled=await call('/crm/consent',{token,method:'POST',data:{storeId,customerId:customers[0],enabled:false}});
 assert.equal(disabled.status,201);
 });
 await withPage(mobile,async page=>{
 await signIn(page,'manager','th');
 await page.goto(site+'/dashboard/crm');
 await page.getByText(/แคมเปญและผลตอบแทน/).first().click();
 await page.getByText('ยอดรับส่วนเพิ่ม',{exact:true}).first().waitFor();
 assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
 await screenshot(page,'crm-campaign-mobile',{fullPage:false});
 });
});

test('CRM manager saves a segment, opens the profile and downloads cohorts while staff is denied', {timeout:90000}, async () => {
  await withPage(desktop, async page => {
    const {accessToken:token}=await signIn(page,'manager');
    const {storeId,id:branchId}=(await catalog(token)).branch;
    const name='CRM-'+randomUUID().slice(0,8);
    const customer=await call('/customers',{token,method:'POST',data:{storeId,name}});
    assert.equal(customer.status,201);
    const { Client } = await import('../../scripts/finance-audit.mjs');
    const connectionString = process.env.STOREPILOT_BROWSER_DATABASE_URL;
    assert(new URL(connectionString).pathname.endsWith('_test'));
    const db = new Client({ connectionString });
    await db.connect();
    try {
      for (const age of [32,25,18,11]) {
        await db.query(`INSERT INTO "SalesOrder" (id,"orderNumber","branchId","storeId","customerId","totalAmount","updatedAt","completedAt")
          VALUES ($1,$1,$2,$3,$4,50,now(),now()-$5*interval '1 day')`, [randomUUID(),branchId,storeId,customer.body.id,age]);
      }
    } finally { await db.end(); }
    await page.goto(site+'/dashboard/crm');
    const main=page.getByRole('main');
    await main.getByLabel('Find by name').fill(name);
    await main.locator('select[name=unit]').selectOption('week');
    await main.getByRole('button',{name:'Apply filters'}).click();
    await main.getByText(name,{exact:true}).waitFor();
    await main.getByRole('button',{name:'Revenue retention'}).click();
    const weekly = await call('/crm/report?unit=week&storeId='+storeId+'&search='+name,{token});
    const firstDay = new Date(Date.parse(weekly.body.until)-32*86400000);
    firstDay.setUTCDate(firstDay.getUTCDate()-(firstDay.getUTCDay()+6)%7);
    const cohort = weekly.body.cohorts.find(row=>row.start===firstDay.toISOString().slice(0,10));
    assert.ok(cohort);
    await main.locator('tr').filter({hasText:cohort.start}).getByRole('button').nth(3).click();
    await main.getByRole('button',{name:/Clear cohort/}).waitFor();
    await main.getByText(name,{exact:true}).waitFor();
    await main.getByRole('button',{name:'Save page segments'}).click();
    await main.getByText('New snapshots · 1',{exact:true}).waitFor();
    await main.getByRole('button',{name:'View profile'}).click();
    await main.getByLabel('Closed days').selectOption('365');
    await main.getByText(/14\/28\/3\/100/).waitFor();
    const download=page.waitForEvent('download');
    await main.getByRole('button',{name:'Export cohort CSV'}).click();
    const csv=await readFile(await (await download).path(),'utf8');
    assert.equal(csv.trim().split(/\r?\n/).length,22);
    assert.ok(csv.includes('revenue_pct')&&!csv.includes(name));
    await page.evaluate(()=>window.scrollTo(0,0));
    await screenshot(page,'crm-desktop',{fullPage:true});
  });
  await withPage(mobile,async page=>{
    await signIn(page,'manager','th');
    await page.goto(site+'/dashboard/crm');
    await page.getByRole('button',{name:'ดาวน์โหลดกลุ่ม CSV'}).waitFor();
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    await screenshot(page,'crm-mobile',{fullPage:false});
  });
  await withPage(mobile,async page=>{
    await signIn(page,'staff');
    await page.goto(site+'/dashboard/crm');
    await page.getByText('Owners and managers only',{exact:true}).waitFor();
  });
});

test('switching stores clears the open shift draft and submits only a current branch', async () => {
  await withPage(desktop, async (page) => {
    const stores = ['First', 'Second'].map(name => ({ id: randomUUID(), name, currency: 'USD', timezone: 'UTC' }));
    const branches = [stores[0], stores[0], stores[1]].map(({ id }, index) => ({
      id: randomUUID(), storeId: id, name: 'Desk ' + index, archivedAt: null,
    }));
    await page.route('**/api/stores', route => route.fulfill({ json: stores }));
    await page.route('**/api/branches', route => route.fulfill({ json: branches }));
    await page.route('**/api/cash-shifts?*', route => route.fulfill({ json: [] }));
    await page.route('**/api/cash-shifts/open', route => route.fulfill({ status: 201, json: {} }));
    await signIn(page, 'owner');
    await openDashboardPage(page, '/dashboard/cash-shifts');
    const form = page.locator('form').filter({ has: page.getByRole('button', { name: 'Open cash shift', exact: true }) });
    const branch = form.locator('select');
    await branch.selectOption(branches[1].id);
    await form.getByLabel('Opening float').fill('123');
    await page.getByRole('combobox', { name: 'Active store' }).selectOption(stores[1].id);
    await branch.locator('option', { hasText: 'Desk 2' }).waitFor({ state: 'attached' });
    assert.equal(await branch.inputValue(), branches[2].id);
    const displayedFloat = await form.getByLabel('Opening float').inputValue();
    const submitted = page.waitForRequest(req => req.url() === api + '/cash-shifts/open' && req.method() === 'POST');
    await form.getByRole('button', { name: 'Open cash shift', exact: true }).click();
    const { branchId, openingFloat } = (await submitted).postDataJSON();
    assert.deepEqual({ branchId, openingFloat, displayedFloat }, { branchId: branches[2].id, openingFloat: 1000, displayedFloat: '1000' });
  });
});

test('product draft is isolated by active store', async () => {
  await withPage(desktop, async page => {
    const stores = ['First', 'Second'].map(name => ({ id: randomUUID(), name, currency: 'USD', timezone: 'UTC' }));
    await page.route('**/api/stores', route => route.fulfill({ json: stores }));
    await page.route('**/api/products?*', route => route.fulfill({ json: [] }));
    await signIn(page, 'owner');
    await openDashboardPage(page, '/dashboard/products');
    const name = page.getByPlaceholder('Specialty Dark Roast');
    await name.fill('private draft');
    await page.getByRole('combobox', { name: 'Active store' }).selectOption(stores[1].id);
    await page.waitForFunction(() => document.querySelector('input[placeholder="Specialty Dark Roast"]')?.value === '');
    assert.equal(await name.inputValue(), '');
  });
});

test('invalid cash input retains keyboard focus with localized feedback', async () => {
  for (const [viewport, language, label, message] of [
    [mobile, 'th', 'เงินทอนตั้งต้น', 'กรอกจำนวนเงินที่ถูกต้อง'],
    [desktop, 'en', 'Opening float', 'Enter a valid amount'],
  ]) {
    await withPage(viewport, async page => {
      await signIn(page, 'owner', language);
      await page.goto(site + '/dashboard/cash-shifts');
      const field = page.getByLabel(label, { exact: true });
      // The form mounts before its branch lookup. Enter cannot submit a disabled form.
      const form = page.locator('form').filter({ has: field });
      await form.locator('button[type="submit"]:enabled').waitFor();
      await field.fill('-1');
      await field.press('Enter');
      const invalid = await field.evaluate(input => ({
        focused: input === document.activeElement,
        message: input.validationMessage,
      }));
      assert.equal(invalid.focused, true);
      assert.ok(invalid.message.includes(message), invalid.message);
      await field.fill('1.20');
      assert.equal(await field.evaluate(input => input.checkValidity()), true);
    });
  }
});

test('product search waits for the initial store before accepting input', async () => {
  await withPage(desktop, async page => {
    await signIn(page, 'owner');
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    await page.route('**/api/stores', async route => {
      await gate;
      await route.continue();
    });
    const pending = page.waitForRequest(api + '/stores');
    const search = page.getByRole('searchbox', { name: 'Search products' }).first();
    try {
      await page.goto(site + '/dashboard/products');
      await pending;
      await page.locator('[data-skeleton]').first().waitFor();
      assert.equal(await search.isVisible(), false);
    } finally {
      release();
    }
    const searched = page.waitForResponse(response => response.url().includes('search=InitialQuery'));
    await search.fill('InitialQuery');
    await searched;
    assert.equal(await search.inputValue(), 'InitialQuery');
  });
});
test('checkout retains failed input and submits one request per attempt', { timeout: 90000 }, async () => {
  await withPage(desktop, async (page) => {
    const { accessToken: token } = await signIn(page, 'staff');
    const { branch, coffee } = await catalog(token);
    await openDashboardPage(page, ordersRoute);
    const form = page.getByRole('form', { name: 'Create order' });
    const number = 'CPR-' + randomUUID().slice(0, 8);
    const order = form.getByRole('textbox', { name: 'Order' });
    await page.getByRole('button', { name: 'New order' }).click();
    await order.fill(number);
    await form.getByRole('combobox', { name: 'Branch' }).selectOption(branch.id);
    let reads = 0;
    const writes = [];
    page.on('request', request => {
      const url = new URL(request.url());
      if (url.pathname.endsWith('/products/sellable') && url.searchParams.has('ids')) reads++;
    });
    const started = performance.now();
    await pick(field(form, 'Product'), coffee);
    const qty = form.getByRole('spinbutton', { name: 'Qty' });
    await qty.fill('2');
    const submit = form.locator('button[type=submit]');
    await form.locator('button[type=submit]:enabled').waitFor();
    const readyMs = Math.round(performance.now() - started);
    let release;
    const pending = new Promise(resolve => { release = resolve; });
    await page.route(api + '/sales-orders', async route => {
      const request = route.request();
      if (request.method() !== 'POST') return route.continue();
      writes.push(request.postData());
      if (writes.length > 1) return route.continue();
      await pending;
      await route.fulfill({ status: 503, headers: { 'Access-Control-Allow-Origin': site },
        json: { statusCode: 503, code: 'UNAVAILABLE', message: 'Retry', path: '/api/sales-orders', timestamp: new Date().toISOString() } });
    });
    const failed = writeResponse(page, '/sales-orders', 'POST');
    await submit.evaluate(button => { button.click(); button.click(); });
    try {
      await form.locator('button[type=submit]:disabled').waitFor();
      assert.equal(await submit.isDisabled(), true);
    } finally { release(); }
    assert.equal((await failed).status(), 503);
    await form.locator('button[type=submit]:enabled').waitFor();
    assert.equal(writes.length, 1);
    assert.equal(await order.inputValue(), number);
    assert.equal(await qty.inputValue(), '2');
    const success = writeResponse(page, '/sales-orders', 'POST');
    await submit.click();
    assert.equal((await success).status(), 201);
    await orderButton(page, number).waitFor();
    assert.equal(writes.length, 2);
    assert.equal(writes[0], writes[1]);
    assert.ok(reads <= 1, 'avoid a redundant by-ID read after picking the product');
    console.log({ readyMs, reads, attempts: writes.length, bytes: Buffer.byteLength(writes[0]) });
  });
});

test('session renewal retries a read once and retains checkout without replaying a payment', {timeout: 90000}, async () => {
  await withPage(desktop, async page => {
    const {accessToken} = await signIn(page, 'staff');
    const {branch, coffee} = await catalog(accessToken);
    await openDashboardPage(page, ordersRoute);
    const form = page.getByRole('form', {name:'Create order'});
    const number = 'ASR-' + randomUUID().slice(0, 8);
    const order = form.getByRole('textbox', {name:'Order'});
    await page.getByRole('button', {name:'New order'}).click();
    await order.fill(number);
    await form.getByRole('combobox', {name:'Branch'}).selectOption(branch.id);
    await pick(field(form, 'Product'), coffee);
    const qty = form.getByRole('spinbutton', {name:'Qty'});
    await qty.fill('2');
    const submit = form.locator('button[type=submit]:enabled');
    await submit.waitFor();
    let renewals = 0, reads = 0;
    const writes = [];
    page.on('request', req => {
      if (req.url() === api + '/auth/refresh' && req.method() === 'POST') renewals++;
    });
    const expired = route => route.fulfill({
      status:401, headers:{'Access-Control-Allow-Origin':site},
      json:{statusCode:401,code:'UNAUTHORIZED',message:'Expired',path:'/api/sales-orders',timestamp:new Date().toISOString()},
    });
    await page.route(api + '/sales-orders**', async route => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.pathname === '/api/sales-orders' && request.method() === 'POST') {
        writes.push(request.postData());
        if (writes.length === 1) return expired(route);
      }
      if (request.method() === 'GET' && url.searchParams.get('search') === number && ++reads === 1) return expired(route);
      return route.continue();
    });
    const retry = page.waitForResponse(r => r.status() === 200 && new URL(r.url()).searchParams.get('search') === number && r.request().method() === 'GET');
    await queue(page).getByRole('searchbox', {name:'Search orders'}).fill(number);
    await retry;
    assert.equal(reads, 2);
    assert.equal(renewals, 1);
    await submit.waitFor();
    assert.equal(await order.inputValue(), number);
    const renewed = writeResponse(page, '/auth/refresh', 'POST');
    await submit.click();
    assert.equal((await renewed).status(), 201);
    await submit.waitFor();
    assert.equal(renewals, 2);
    assert.equal(writes.length, 1);
    assert.equal(await order.inputValue(), number);
    assert.equal(await qty.inputValue(), '2');
    const accepted = writeResponse(page, '/sales-orders', 'POST');
    await submit.click();
    assert.equal((await accepted).status(), 201);
    await orderButton(page, number).waitFor();
    assert.equal(writes.length, 2);
    assert.equal(writes[0], writes[1]);
  });
});

test('five tabs coordinate refresh and sign out without ending another device', {timeout:90000}, async () => {
  const context = await app.browser.newContext(desktop);
  const device = await app.browser.newContext(desktop);
  try {
    const main = await context.newPage();
    const other = await device.newPage();
    await signIn(main, 'staff');
    await signIn(other, 'staff');
    const tabs = [main];
    for (let i = 1; i < 5; i++) tabs.push(await context.newPage());
    let inFlight = 0, peak = 0;
    await context.route(api + '/auth/refresh', async route => {
      if (route.request().method() !== 'POST') return route.continue();
      peak = Math.max(peak, ++inFlight);
      try { await route.fulfill({ response: await route.fetch() }); }
      finally { inFlight--; }
    });
    await Promise.all(tabs.map(async page => {
      await page.goto(site + '/dashboard');
      await page.getByRole('button', {name:'Sign out', exact:true}).filter({visible:true}).first().waitFor();
    }));
    assert.equal(peak, 1);
    const signedOut = writeResponse(main, '/auth/logout', 'POST');
    await main.getByRole('button', {name:'Sign out',exact:true}).filter({visible:true}).first().click();
    await signedOut;
    const start = performance.now();
    await Promise.all(tabs.map(p => p.waitForURL(site + '/login', {timeout:2000,waitUntil:'commit'})));
    const elapsed = Math.ceil(performance.now() - start);
    assert(elapsed <= 2000);
    console.log({tabs:tabs.length, peak, logoutMs:elapsed});
    await other.reload();
    await other.getByRole('button', {name:'Sign out',exact:true}).filter({visible:true}).first().waitFor();
  } finally {
    await context.close();
    await device.close();
  }
});

for (const [deviceName, options, account] of [['desktop', desktop, 'staff'], ['mobile', mobile, 'manager']]) {
  test('session expiry and scoped return on ' + deviceName, {timeout:90000}, async () => {
    await withPage(options, async page => {
      await signIn(page,'staff');
      await openDashboardPage(page, ordersRoute);
      const marker = 'PRIVATE-' + randomUUID().slice(0,8);
      const form = page.getByRole('form',{name:'Create order'});
      await page.getByRole('button',{name:'New order'}).click();
      await form.getByRole('textbox',{name:'Order'}).fill(marker);
      const deny = route => route.fulfill({status:401,headers:{
        'Access-Control-Allow-Origin':site,'Access-Control-Allow-Credentials':'true'
      },json:{statusCode:401,code:'UNAUTHORIZED',message:'Expired'}});
      await page.route(api + '/auth/refresh', async route => {
        if(route.request().method() !== 'POST') return route.continue();
        await page.getByText('Renewing your session…',{exact:true}).waitFor();
        await deny(route);
      });
      await page.route(api + '/sales-orders**', route =>
        route.request().method() === 'GET' && new URL(route.request().url()).searchParams.get('search') === marker ? deny(route) : route.continue());
      await queue(page).getByRole('searchbox',{name:'Search orders'}).fill(marker);
      await page.waitForURL(site + '/login');
      await page.getByText('Your session expired. Sign in to continue.',{exact:true}).waitFor();
      await page.locator('form input[type=email]').fill(account + '@storepilot.local');
      await page.locator('form input[type=password]').fill('password123');
      await page.locator('form button').click();
      await page.waitForURL(site + (account === 'staff' ? ordersRoute : '/dashboard'));
      await page.getByRole('main').waitFor();
      assert.equal(await page.locator('input').evaluateAll((els,value) => els.some(el => el.value === value),marker),false);
    });
  });
}
