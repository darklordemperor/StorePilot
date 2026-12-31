import { readdirSync, readFileSync } from 'node:fs';
import { posix, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { backendGraph } from './backend-boundaries.mjs';

const root = new URL('../', import.meta.url);
const scopes = ['nestbackend/src', 'nextjsfrontend/app', 'nextjsfrontend/lib', 'nextjsfrontend/components'];

// Two existing controllers probe database readiness and revalidate SSE sessions.
const databaseControllers = new Set([
  'nestbackend/src/health/health.controller.ts',
  'nestbackend/src/events/events.controller.ts',
]);

export function violation(file, specifier) {
  const target = specifier.startsWith('@/') ? posix.normalize('nextjsfrontend/' + specifier.slice(2))
    : specifier.startsWith('.') ? posix.join(posix.dirname(file), specifier) : specifier;
  const front = file.startsWith('nextjsfrontend/');
  if (front && /^(nestbackend|@prisma|@nestjs)(\/|$)/.test(target)) return 'UI cannot import the backend runtime';
  if (!front && /^nextjsfrontend(\/|$)/.test(target)) return 'API cannot import the UI';
  if (front && !file.startsWith('nextjsfrontend/app/') && target.startsWith('nextjsfrontend/app/')) {
    return 'Shared code cannot depend on routes';
  }
  if (file.startsWith('nextjsfrontend/lib/') && target.startsWith('nextjsfrontend/components/') &&
      !(file === 'nextjsfrontend/lib/use-api-resource.ts' && target === 'nextjsfrontend/components/auth-provider')) {
    return 'Libraries cannot import UI components';
  }
  if (file.endsWith('.service.ts') && /\.controller(\.[jt]s)?$/.test(target)) return 'Service depends on controller';
  if (file.endsWith('.controller.ts') && !databaseControllers.has(file) &&
      /(?:^@prisma\/client|\/(?:generated\/prisma\/client|prisma\.service)(?:\.[jt]s)?$)/.test(target)) return 'Delegate database access to services';
}

export function inspect(file, source, graph) {
  const ast = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  if (ast.parseDiagnostics.length) throw Error('Invalid syntax in ' + file);
  const findings = [];
  function visit(node) {
    let spec;
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) spec = node.moduleSpecifier;
    if (ts.isCallExpression(node) && (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
        (ts.isIdentifier(node.expression) && node.expression.text === 'require'))) spec = node.arguments[0];
    if (ts.isExternalModuleReference(node)) spec = node.expression;
    if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) spec = node.argument.literal;
    if (spec && ts.isStringLiteralLike(spec)) {
      const error = violation(file, spec.text) ?? graph?.observe(file, spec.text, node);
      if (error) findings.push(file + ':' + (ast.getLineAndCharacterOfPosition(spec.getStart()).line + 1) + ' ' + error);
    }
    ts.forEachChild(node, visit);
  }
  visit(ast);
  return findings;
}

function files(dir) {
  return readdirSync(new URL(dir, root), { withFileTypes: true }).flatMap(entry => {
    const path = dir + '/' + entry.name;
    if (entry.isDirectory()) return ['generated', 'test', '__tests__'].includes(entry.name) ? [] : files(path);
    return entry.isFile() && /\.tsx?$/.test(path) && !/\.(spec|test|d)\.tsx?$/.test(path) ? [path] : [];
  });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const paths = [...scopes.flatMap(files), 'nextjsfrontend/proxy.ts'];
  const graph = backendGraph(paths);
  const failures = paths.flatMap(file => inspect(file, readFileSync(new URL(file, root), 'utf8'), graph));
  failures.push(...graph.failures());
  if (process.argv.includes('--diagram')) console.log(graph.edges().join('\n'));
  console.log('QUAL boundaries:', paths.length, 'files,', failures.length, 'violations');
  for (const failure of failures) console.error(failure);
  if (failures.length) process.exitCode = 1;
}
