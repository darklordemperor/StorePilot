export function reviewSizes(modules, functions) {
  const results = [];
  for (const { path, lines } of modules) {
    if (lines > 500) results.push({ id: path, lines });
  }
  for (const { path, name, lines } of functions) {
    const limit = /^use[A-Z]/.test(name) ? 150 : /^[A-Z]/.test(name) && path.endsWith('.tsx') ? 200 : Infinity;
    if (lines > limit) results.push({ id: path + '#' + name, lines });
  }
  return results;
}

export function checkExceptions(outliers, exceptions) {
  const remaining = new Set(Object.keys(exceptions));
  const failures = [];
  for (const { id, lines } of outliers) {
    const entry = exceptions[id];
    if (!remaining.delete(id) || !entry?.reason?.trim() || !Number.isInteger(entry.max) || lines > entry.max) {
      failures.push(id + ' has ' + lines + ' lines. Extract a responsibility or review the exception.');
    }
  }
  for (const id of remaining) failures.push('Remove obsolete exception ' + id);
  return failures;
}
