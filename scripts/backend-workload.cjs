// Compare two compiled revisions on the same isolated seed. No writes or raw customer output.
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const { PrismaService } = require('../nestbackend/dist/src/prisma/prisma.service');
const { StatisticsService } = require('../nestbackend/dist/src/statistics/statistics.service');
const { ProductsService } = require('../nestbackend/dist/src/products/products.service');

const url = new URL(process.env.STOREPILOT_TEST_DATABASE_URL);
assert.ok(url.pathname.endsWith('_test') && url.href === new URL(process.env.DATABASE_URL).href);
const db = new PrismaService();
const reports = new StatisticsService(db);
const catalog = new ProductsService(db);

async function queries() {
  const histogram = await db.driver.registry.getSingleMetric('storepilot_db_query_seconds').get();
  return histogram.values.filter(v => v.metricName.endsWith('_count')).reduce((n, v) => n + v.value, 0);
}

async function measure(run, samples) {
  const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
  const expected = hash(await run());
  const times = [];
  const before = await queries();
  for (let i = 0; i < samples; i++) {
    const start = performance.now();
    const value = await run();
    times.push(performance.now() - start);
    assert.equal(hash(value), expected);
  }
  times.sort((a, b) => a - b);
  const calls = (await queries() - before) / samples;
  assert.ok(calls > 0);
  return { samples, calls, p95: +times[Math.ceil(samples * 0.95) - 1].toFixed(2), hash: expected };
}

function preview(storeId, count) {
  const rows = Array.from({ length: count }, (_, i) => ({ sku: 'BEQ-' + i, name: 'Sample ' + i, price: 1.25 }));
  return async () => {
    let valid = 0;
    for (let i = 0; i < count; i += 500) {
      const batch = await catalog.importCatalog({ storeId, dryRun: true, rows: rows.slice(i, i + 500) }, 'preview');
      assert.equal(batch.createdCount, 0);
      valid += batch.validCount;
    }
    assert.equal(valid, count);
    return valid;
  };
}

async function compare() {
  const order = await db.salesOrder.findFirstOrThrow({ where: { status: 'COMPLETED' }, orderBy: { id: 'asc' } });
  const storeId = order.storeId;
  const day = offset => new Date(order.createdAt.getTime() + offset * 86400000).toISOString().slice(0, 10);
  const range = { storeId, startDate: day(-2), endDate: day(2) };
  const cases = {
    branch: () => reports.branchPerformance(range),
    executive: () => reports.executiveSummary(storeId),
    alerts: () => reports.operationalAlerts(storeId),
    valuation: () => reports.inventoryValuation(storeId),
    staff: () => reports.staffPerformance(storeId, 2, range.startDate, range.endDate),
    finance: () => reports.consolidatedPnl('USD', storeId),
    preview1000: preview(storeId, 1000),
    preview10000: preview(storeId, 10000),
  };
  const results = {};
  for (const [name, run] of Object.entries(cases)) {
    results[name] = await measure(run, 20);
    console.log(name, results[name].calls, results[name].p95);
  }
  const path = 'output/beq/workload-';
  fs.mkdirSync('output/beq', { recursive: true });
  const baseline = process.argv[2] === 'before';
  fs.writeFileSync(path + (baseline ? 'before' : 'after') + '.json', JSON.stringify(results, null, 2));
  if (baseline) return;
  const previous = JSON.parse(fs.readFileSync(path + 'before.json', 'utf8'));
  for (const [name, result] of Object.entries(results)) {
    const old = previous[name];
    assert.equal(result.hash, old.hash, name + ' result changed');
    assert.ok(result.calls <= old.calls, name + ' added queries');
    assert.ok(result.p95 <= Math.max(old.p95 * 2, old.p95 + 25), name + ' latency regression');
  }
}

compare().finally(() => db.$disconnect());
