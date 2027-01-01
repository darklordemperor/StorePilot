import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { measure, productionFiles, summarize } from './backend-readability.mjs';

export function violations(files) {
  const failures = [];
  function check(label, value, limit) {
    if (value > limit) failures.push(`${label} = ${value} (limit ${limit})`);
  }
  if (!files.length) failures.push('Missing backend sources');
  for (const file of files) {
    check(file.path + ' lines', file.lines, 500);
    check(file.path + ' explicit any', file.any, 0);
    for (const item of file.classes) {
      check(file.path + ' ' + item.name + ' constructor parameters', item.parameters, 5);
    }
    for (const fn of file.functions) {
      const label = file.path + ':' + fn.start + ' ' + fn.name;
      check(label + ' lines', fn.lines, 100);
      check(label + ' complexity', fn.complexity, 15);
      check(label + ' nesting', fn.nesting, 4);
    }
  }
  return failures;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const baseline = JSON.parse(readFileSync('docs/beq-baseline.json', 'utf8'));
  const files = productionFiles().map(measure);
  const report = summarize(files);
  console.table(Object.entries(report.counts).map(([metric, current]) =>
    ({ metric, baseline: baseline.counts[metric], current })));
  const failures = violations(files);
  if (failures.length) {
    console.error(failures.join('\n'));
    process.exitCode = 1;
  }
}
