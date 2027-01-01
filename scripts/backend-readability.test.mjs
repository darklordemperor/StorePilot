import { violations } from './backend-budgets.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { measure, summarize } from './backend-readability.mjs';

test('attribute decisions and depth to their own scope', () => {
  const file = measure({ path: 'example.ts', text: `
    class Reader {
      constructor(private db: Db, private cache: Cache) {}
      read(x: any) {
        if (x && x.items) {
          for (const item of x.items) item.map(v => v ? v : 0);
        }
        return x as Value;
      }
    }` });
  assert.equal(file.classes[0].parameters, 2);
  assert.equal(file.any, 1);
  assert.equal(file.assertions, 1);
  assert.deepEqual(file.functions.map(fn => [fn.complexity, fn.nesting]), [[1, 0], [4, 2], [2, 1]]);
  assert.equal(summarize([file]).top[0].name, 'read');
});

test('report caps ranking, counts non-default cases and rejects invalid source', () => {
  const text = 'function choose(x) { switch(x) { case 0: return 1; default: return 0; } }';
  const file = measure({ path: 'choice.ts', text });
  assert.equal(file.functions[0].complexity, 2);
  assert.equal(summarize(Array(25).fill(file)).top.length, 20);
  assert.throws(() => measure({ path: 'x.ts', text: 'const = ;' }), /Invalid TypeScript/);
});

test('rejects missing sources and each budget regression independently', () => {
  assert.ok(violations([]).length);
  const file = { path: 'edge.ts', lines: 500, any: 0,
    classes: [{ name: 'Store', parameters: 5 }],
    functions: [{ name: '(callback)', start: 2, lines: 100, complexity: 15, nesting: 4 }] };
  assert.deepEqual(violations([file]), []);
  for (const [target, metric] of [[file, 'lines'], [file, 'any'], [file.classes[0], 'parameters'],
    ...['lines', 'complexity', 'nesting'].map(key => [file.functions[0], key])]) {
    target[metric]++;
    assert.equal(violations([file]).length, 1, metric);
    target[metric]--;
  }
});

test('reports a deeply nested callback even when the outer method passes', () => {
  const sample = 'rows.map(row => { if(row) if(a) if(b) if(c) if(d) save(); });';
  const file = measure({ path: 'sample.ts', text: sample });
  assert.match(violations([file])[0], /sample.ts:1 .* nesting/);
});
