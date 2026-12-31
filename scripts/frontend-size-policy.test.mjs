import test from 'node:test';
import assert from 'node:assert/strict';
import { reviewSizes, checkExceptions } from './frontend-size-policy.mjs';

test('limits are inclusive and exceptions only apply to the reviewed path, symbol and size', () => {
  const path = 'app/page.tsx';
  const measure = n => reviewSizes([{ path, lines: 500 + n }], [
    { path, name: 'Page', lines: 200 + n },
    { path, name: 'useCart', lines: 150 + n },
  ]);
  assert.deepEqual(measure(0), []);
  const outliers = measure(1);
  assert.equal(outliers.length, 3);
  const exceptions = Object.fromEntries(outliers.map(({ id, lines }) => [id, { max: lines, reason: 'fixture' }]));
  assert.deepEqual(checkExceptions(outliers, exceptions), []);
  assert.equal(checkExceptions(measure(2), exceptions).length, 3);
  assert.equal(checkExceptions([], exceptions).length, 3);
  assert.equal(checkExceptions(outliers, {}).length, 3);
});
