import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const [before, after] = process.argv
  .slice(2)
  .map((file) => JSON.parse(readFileSync(file, 'utf8')));
assert(before && after, 'Pass two --plans JSON files');
assert.equal(before.orders, after.orders);
assert(before.orders >= 1_000_000);
assert.equal(Object.keys(after.hashes).length, 12);
assert.deepEqual(
  after.hashes,
  before.hashes,
  'Store reports or list/cursor responses changed',
);
for (const page of [
  'sales-orders',
  'customers',
  'stock-movements',
  'inventory-stock',
]) {
  for (const result of [before, after]) {
    for (const limit of [5, 50]) {
      const key = page + '/' + limit;
      assert.deepEqual(result.pageRows[key], [limit, limit, limit], key);
      assert(result.queriesPerRequest[key].every((n) => n > 0));
    }
    assert.deepEqual(
      result.queriesPerRequest[page + '/5'],
      result.queriesPerRequest[page + '/50'],
      page,
    );
  }
}
for (const path of ['statistics/executive-summary', 'crm/report']) {
  const [a, b] = [before, after].map((result) => {
    const values = result.execution[path];
    assert.equal(values.length, 9);
    assert(values.every((x) => Number.isFinite(x) && x > 0));
    return [...values].sort((x, y) => x - y)[4];
  });
  console.log(path, a, b, ((1 - b / a) * 100).toFixed(2) + '%');
  assert(b <= a * 0.7, path + ' below 30% reduction');
}
