import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const sourceRoot = fileURLToPath(new URL('../nestbackend/src/', import.meta.url));
const logical = new Set([ts.SyntaxKind.AmpersandAmpersandToken, ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken]);

export function productionFiles() {
  return readdirSync(sourceRoot, { recursive: true })
    .map(name => name.replaceAll('\\', '/'))
    .filter(name => name.endsWith('.ts') && !/(^|\/)(generated|test|__tests__)\/|\.(spec|test|d)\.ts$/.test(name))
    .sort().map(path => ({ path, text: readFileSync(join(sourceRoot, path), 'utf8') }));
}

function control(node) {
  return ts.isIfStatement(node) || ts.isConditionalExpression(node) || ts.isCatchClause(node) ||
    ts.isIterationStatement(node, false) || ts.isSwitchStatement(node);
}

function decision(node) {
  return (control(node) && !ts.isSwitchStatement(node)) || ts.isCaseClause(node) ||
    (ts.isBinaryExpression(node) && logical.has(node.operatorToken.kind));
}

function functionName(node) {
  if (ts.isConstructorDeclaration(node)) return 'constructor';
  return node.name?.getText() ?? node.parent.name?.getText() ?? '(callback)';
}

export function measure({ path, text }) {
  const source = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true);
  if (source.parseDiagnostics.length) throw new Error('Invalid TypeScript in ' + path);
  const line = pos => source.getLineAndCharacterOfPosition(pos).line + 1;
  const span = node => line(node.end) - line(node.getStart()) + 1;
  const file = { path, lines: text.trimEnd().split('\n').length, classes: [], functions: [], any: 0, assertions: 0 };
  function visit(node, owner, depth) {
    if (node.kind === ts.SyntaxKind.AnyKeyword) file.any++;
    if (ts.isAsExpression(node) || ts.isTypeAssertionExpression(node)) file.assertions++;
    if (ts.isClassLike(node)) {
      const constructor = node.members.find(ts.isConstructorDeclaration);
      file.classes.push({ name: node.name?.getText() ?? '(anonymous)', lines: span(node),
        parameters: constructor?.parameters.length ?? 0 });
    }
    if (ts.isFunctionLike(node) && node.body) {
      owner = { name: functionName(node), start: line(node.getStart()), lines: span(node), complexity: 1, nesting: 0 };
      file.functions.push(owner);
      depth = 0;
    }
    if (owner && decision(node)) owner.complexity++;
    if (owner && control(node)) owner.nesting = Math.max(owner.nesting, ++depth);
    ts.forEachChild(node, child => visit(child, owner, depth));
  }
  visit(source, undefined, 0);
  return file;
}

export function summarize(files) {
  const functions = files.flatMap(file => file.functions.map(fn => ({ path: file.path, ...fn })));
  const classes = files.flatMap(file => file.classes);
  const sum = key => files.reduce((n, file) => n + file[key], 0);
  const top = functions.sort((a, b) => b.complexity - a.complexity || b.nesting - a.nesting ||
    b.lines - a.lines || a.path.localeCompare(b.path, 'en') || a.start - b.start).slice(0, 20);
  return {
    counts: { files: files.length, lines: sum('lines'), classes: classes.length, functions: functions.length,
      filesOver500: files.filter(file => file.lines > 500).length,
      namedOver100: functions.filter(fn => fn.lines > 100 && fn.name !== '(callback)').length,
      complexityOver15: functions.filter(fn => fn.complexity > 15).length,
      nestingOver4: functions.filter(fn => fn.nesting > 4).length,
      constructorsOver5: classes.filter(item => item.parameters > 5).length,
      explicitAny: sum('any'), assertions: sum('assertions') },
    top, files,
  };
}

function markdown(report) {
  const { counts, top, coverage, duplication } = report;
  return [
    '# Backend readability inventory', '',
    ...Object.entries(counts).map(([key, value]) => '- ' + key + ' = ' + value),
    '- Duplicate lines = ' + duplication.duplicatedLines + ' of ' + duplication.lines + ' (' + duplication.percentage.toFixed(2) + '%)',
    '- Unit coverage (lines / branches / functions) = ' + [coverage.lines, coverage.branches, coverage.functions].map(m => m.pct + '%').join(' / '),
    '', '## Top 20 by cyclomatic complexity', '',
    '| Source | Function | Complexity | Depth | Lines |', '| --- | --- | ---: | ---: | ---: |',
    ...top.map(fn => '| ' + [fn.path + ':' + fn.start, fn.name, fn.complexity, fn.nesting, fn.lines].join(' | ') + ' |'),
    '',
  ].join('\n');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const out = 'output/beq';
  mkdirSync(out, { recursive: true });
  const report = summarize(productionFiles().map(measure));
  const json = path => JSON.parse(readFileSync(path, 'utf8'));
  report.duplication = json(out + '/jscpd-report.json').statistics.total;
  report.coverage = json('nestbackend/coverage/coverage-summary.json').total;
  writeFileSync(out + '/inventory.json', JSON.stringify(report, null, 2) + '\n');
  writeFileSync(out + '/inventory.md', markdown(report));
  console.log(report.counts);
}
