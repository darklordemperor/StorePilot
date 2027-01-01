// Run the real boundary tests against isolated copies. A runner error never counts as a kill.
import { strict as assert } from 'node:assert';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const backend = resolve('nestbackend');
const require = createRequire(join(backend, 'package.json'));
const source = join(backend, 'src', 'common');
const cases = [
  ['Decimal.ROUND_HALF_UP', 'Decimal.ROUND_DOWN', 'rounds 1.005 half up'],
  ['Decimal.min(', 'Decimal.max(', 'caps discounts'],
  ['.div(100)', '.div(10)', 'caps discounts'],
];
const original = readFileSync(join(source, 'amounts.ts'), 'utf8');
mkdirSync('output/beq', { recursive: true });
const dir = mkdtempSync(resolve('output/beq/mutation-'));

function run(code, expected) {
  writeFileSync(join(dir, 'amounts.ts'), code);
  const result = spawnSync(process.execPath, [
    require.resolve('jest/bin/jest'), '--rootDir', dir, '--runInBand', '--no-cache', '--json',
  ], { cwd: backend, encoding: 'utf8', windowsHide: true, timeout: 90000 });
  if (result.error || result.signal || !result.stdout) throw Error(result.stderr || String(result.error));
  const report = JSON.parse(result.stdout);
  assert.equal(report.numRuntimeErrorTestSuites, 0);
  assert.ok(report.numTotalTests >= 5);
  assert.equal(report.numPendingTests, 0);
  if (!expected) {
    assert.equal(result.status, 0, result.stderr);
    return;
  }
  assert.equal(result.status, 1, 'Survived mutation for ' + expected);
  const failed = report.testResults.flatMap(test => test.assertionResults)
    .filter(test => test.status === 'failed');
  assert.ok(failed.some(test => test.title.includes(expected)), result.stderr);
}

try {
  for (const file of ['amounts.spec.ts', 'timezone.ts']) copyFileSync(join(source, file), join(dir, file));
  run(original);
  for (const [before, after, test] of cases) {
    assert.ok(original.includes(before));
    run(original.replace(before, after), test);
    console.log('Killed', before, '->', after);
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}
