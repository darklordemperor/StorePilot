// A reproducible review inventory. Branch counts are signals, not a complexity score.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { reviewSizes, checkExceptions } from './frontend-size-policy.mjs';

const root = fileURLToPath(new URL('../nextjsfrontend/', import.meta.url));
const files = ['app', 'components', 'lib'].flatMap(dir =>
  readdirSync(join(root, dir), { recursive: true })
    .filter(name => /\.tsx?$/.test(name))
    .map(name => dir + '/' + name.replaceAll('\\', '/'))
).sort();
const functions = [];
const modules = files.map(path => {
  const text = readFileSync(join(root, path), 'utf8');
  const source = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true);
  if (source.parseDiagnostics.length) throw Error('Syntax error in ' + path);
  const line = pos => source.getLineAndCharacterOfPosition(pos).line + 1;
  let clears = 0, fullClears = 0;
  function visit(node, owner) {
    if (ts.isFunctionLike(node) && node.body) {
      const start = line(node.getStart());
      owner = { path, name: node.name?.getText() ?? node.parent.name?.getText() ?? '(callback)',
        start, lines: line(node.end) - start + 1, states: 0, branches: 0 };
      functions.push(owner);
    }
    if (owner && (ts.isIfStatement(node) || ts.isConditionalExpression(node) ||
        ts.isCaseClause(node) || ts.isIterationStatement(node, false) || ts.isCatchClause(node))) owner.branches++;
    if (ts.isCallExpression(node)) {
      const name = node.expression.getText();
      if (owner && name === 'useState') owner.states++;
      if (name === 'clearResourceCache') {
        clears++;
        if (!node.arguments.length) fullClears++;
      }
    }
    ts.forEachChild(node, child => visit(child, owner));
  }
  visit(source);
  return { path, lines: text.trimEnd().split('\n').length, clears, fullClears };
});
const reviewTargets = functions.filter(({ path, name }) =>
  /^(?:[A-Z]|use[A-Z])/.test(name) &&
  /^app\/dashboard\/(?:page\.tsx|_overview\/.*|cash-shifts\/.*|products\/(?:page|product-editor|product-catalog)\.tsx)$/.test(path)
);
const sum = key => modules.reduce((total, item) => total + item[key], 0);
const largest = (items, key) => [...items].sort((a,b) => b[key] - a[key]).slice(0, 10);
const outliers = reviewSizes(modules, functions);
if (process.argv.includes('--check')) {
  const exceptions = JSON.parse(readFileSync(new URL('./frontend-exceptions.json', import.meta.url), 'utf8'));
  const failures = checkExceptions(outliers, exceptions);
  if (failures.length) throw Error(failures.join('\n'));
  console.log('Reviewed ' + modules.length + ' files and ' + outliers.length + ' exceptions.');
} else console.log(JSON.stringify({
  outliers,
  files: modules.length, lines: sum('lines'), over500: modules.filter(m => m.lines > 500).length,
  clears: sum('clears'), fullClears: sum('fullClears'), largestFiles: largest(modules, 'lines'),
  longestFunctions: largest(functions, 'lines'), mostBranches: largest(functions, 'branches'),
  mostState: largest(functions, 'states'),
  reviewedComponents: largest(reviewTargets.filter(f => !f.name.startsWith('use')), 'lines'),
  reviewedHooks: largest(reviewTargets.filter(f => f.name.startsWith('use')), 'lines'),
}, null, 2));
