// Run one mutation at a time against disposable copies. Never rewrite the source tree.
import { strict as assert } from 'node:assert';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

const root = new URL('../nextjsfrontend/', import.meta.url);
const suite = 'test/quality.test.mjs';
const sales = 'app/dashboard/sales-orders/';
const cases = [
  ['app/dashboard/products/product-form.ts', 'Number(form.price) ===', 'Number(form.price) !=='],
  [sales + 'order-line-data.ts', 'line.cents, 0) / 100', 'line.cents, 0) / 10'],
  [sales + 'order-payment.ts', 'secondaryAmount > 0', 'secondaryAmount >= 0'],
  [sales + 'order-payment.ts', 'primaryAmount > 0', 'primaryAmount >= 0'],
  [sales + 'order-payment.ts', '&& promoReady', '|| promoReady'],
  [sales + 'order-payment.ts', 'form.splitPayment &&', 'form.splitPayment ||'],
  ['lib/auth-response.ts', 'role !== "OWNER"', 'role !== "ADMIN"'],
  ['lib/auth-response.ts', '!value.trim()', 'false'],
  ['lib/api-error.ts', 'response.status,', '200,'],
  ['lib/api-error.ts', 'if (response.ok)', 'if (!response.ok)'],
];

const sandbox = mkdtempSync(join(tmpdir(), 'storepilot-quality-'));
function run() {
  const result = spawnSync(process.execPath, [
    '--experimental-strip-types', '--test', '--test-concurrency=1', '--test-reporter=tap', suite,
  ], { cwd: sandbox, encoding: 'utf8', timeout: 30000, windowsHide: true });
  if (result.error || result.signal || !/^# tests [1-9]/m.test(result.stdout)) {
    throw Error('Mutation test runner failed to complete');
  }
  return result;
}

try {
  const originals = new Map();
  for (const path of new Set([suite, ...cases.map(([path]) => path)])) {
    const source = readFileSync(new URL(path, root), 'utf8');
    originals.set(path, source);
    mkdirSync(dirname(join(sandbox, path)), { recursive: true });
    writeFileSync(join(sandbox, path), source);
  }
  const baseline = run();
  assert.equal(baseline.status, 0, 'The unmodified test suite must pass');
  assert.match(baseline.stdout, /^# skipped 0$/m);
  let killed = 0;
  for (const [path, from, to] of cases) {
    const original = originals.get(path);
    assert.equal(original.split(from).length, 2, 'Mutation target changed in ' + path + ': ' + from);
    writeFileSync(join(sandbox, path), original.replace(from, to));
    const mutant = run();
    writeFileSync(join(sandbox, path), original);
    if (mutant.status === 1 && /^not ok \d+ - /m.test(mutant.stdout) &&
        /ERR_ASSERTION|Invalid authentication response|ApiError/.test(mutant.stdout) &&
        !/SyntaxError|ERR_MODULE_NOT_FOUND/.test(mutant.stdout)) {
      killed++;
    } else {
      console.error('Survivor or invalid run:', path, from, '=>', to);
    }
  }
  console.log('QUAL mutations:', killed + '/' + cases.length);
  if (killed !== cases.length) process.exitCode = 1;
} finally {
  rmSync(sandbox, { recursive: true, force: true });
}
