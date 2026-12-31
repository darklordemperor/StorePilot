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
