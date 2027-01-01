import { build } from 'esbuild';
import { gzipSync } from 'node:zlib';
import { execFileSync } from 'node:child_process';
import { relative, sep } from 'node:path';
import { validateLevels } from '../nextjsfrontend/lib/api/validate-response.ts';

const base = process.argv[2];
if (!/^[a-f0-9]{7,40}$/.test(base)) throw Error('Pass the pre-validation commit SHA');
for (const revision of [base, 'working']) {
  const result = await build({
    stdin: { contents: ['auth','sales','stock'].map(name =>
      "export * from './nextjsfrontend/lib/api/" + name + ".ts';").join('\n'), resolveDir: process.cwd() },
    format: 'esm', platform: 'browser', minify: true, write: false, bundle: true,
    plugins: revision === 'working' ? [] : [{
      name: 'baseline',
      setup(api) {
        api.onLoad({ filter: /\.ts$/ }, ({ path }) => ({
          contents: execFileSync('git', ['show', base + ':' + relative(process.cwd(), path).split(sep).join('/')]),
          loader: 'ts',
        }));
      },
    }],
  });
  const { contents } = result.outputFiles[0];
  console.log(revision, 'bytes', contents.length, 'gzip', gzipSync(contents).length);
}

const payload = JSON.stringify({ hasMore: true, items: Array.from({ length: 50 }, (_, i) => ({
  productId: String(i), branchId: 'b', sku: 'a', product: 'item', branch: 'main', price: '12.34',
  quantity: 3, minimum: 2, target: 4, needed: 0, isLow: false, isActive: true, isArchived: false,
})) });
const times = [[], []];
for (let i = 0; i < 5500; i++) {
  for (const mode of [i % 2, 1 - i % 2]) {
    const start = performance.now();
    const page = JSON.parse(payload);
    if (mode) validateLevels(page);
    if (i >= 500) times[mode].push(performance.now() - start);
  }
}
for (const [i, samples] of times.entries()) {
  samples.sort((a,b) => a-b);
  console.log(i ? 'validated' : 'parse', 'ms p50', samples[2499], 'p95', samples[4749]);
}
