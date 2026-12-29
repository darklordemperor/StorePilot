import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const root = new URL('../', import.meta.url);
const require = createRequire(new URL('nestbackend/package.json', root));
const { Linter } = require('eslint');
const { parser } = require('typescript-eslint');
const linter = new Linter();
const report = new URL('docs/performance/qual-01.json', root);
const limits = { complexity: 20, lines: 500 };

function sources(dir) {
  const files = [];
  for (const entry of readdirSync(new URL(dir, root), { withFileTypes: true })) {
    const path = dir + '/' + entry.name;
    if (entry.isDirectory() && !['generated', '__tests__', 'test', 'tests'].includes(entry.name)) {
      files.push(...sources(path));
    } else if (entry.isFile() && /\.tsx?$/.test(path) && !/\.(spec|test|d)\.tsx?$/.test(path)) {
      files.push(path);
    }
  }
  return files;
}

function measure(source, path) {
  const messages = linter.verify(source, {
    files: ['**/*.ts', '**/*.tsx'],
    languageOptions: { parser },
    rules: { complexity: ['error', 0] },
  }, { filename: path, allowInlineConfig: false });
  return messages.map(({ message, ruleId, line, column }) => {
    const match = /^(.+) has a complexity of (\d+)\./.exec(message);
    if (ruleId !== 'complexity' || !match) throw Error(path + ':' + line + ' ' + message);
    return { name: match[1], line, column, score: Number(match[2]) };
  });
}

function audit(paths) {
  const digest = createHash('sha256');
  const hotspots = [];
  const files = [];
  const scores = [];
  for (const path of paths.sort()) {
    const source = readFileSync(new URL(path, root), 'utf8').replaceAll('\r\n', '\n');
    digest.update(path + '\0' + source + '\0');
    const units = measure(source, path);
    const lines = source ? source.replace(/\n$/, '').split('\n').length : 0;
    const max = Math.max(0, ...units.map(unit => unit.score));
    files.push({ path, lines, units: units.length, max });
    for (const unit of units) {
      scores.push(unit.score);
      if (unit.score > limits.complexity) hotspots.push({ path, ...unit });
    }
  }
  assert.ok(scores.length);
  scores.sort((a, b) => a - b);
  hotspots.sort((a, b) => b.score - a.score);
  const summary = {
    files: files.length, units: scores.length, p95: scores[Math.ceil(scores.length * 0.95) - 1],
    peak: scores.at(-1), aboveLimit: hotspots.length,
    longFiles: files.filter(file => file.lines > limits.lines).length,
  };
  return { summary, digest: digest.digest('hex'), hotspots, files };
}

process.chdir(fileURLToPath(root));
assert.deepEqual(measure('function f(x: boolean) { return x ? 1 : 0 }', 'sample.ts').map(u => u.score), [2]);
assert.deepEqual(measure('const View = () => <div />;', 'sample.tsx').map(u => u.score), [1]);
assert.throws(() => measure('const = ;', 'broken.ts'), /broken.ts/);
const backend = audit(sources('nestbackend/src'));
const frontend = audit(['app', 'components', 'lib'].flatMap(dir => sources('nextjsfrontend/' + dir))
  .concat('nextjsfrontend/proxy.ts'));
const json = JSON.stringify({ eslint: Linter.version, limits, backend, frontend }, null, 2) + '\n';
if (process.argv[2] === '--write') writeFileSync(report, json);
else if (process.argv[2] === '--check') {
  if (readFileSync(report, 'utf8').replaceAll('\r\n', '\n') !== json) throw Error('Complexity baseline changed');
} else process.stdout.write(json);
for (const side of [backend, frontend]) console.error('QUAL', JSON.stringify(side.summary));
