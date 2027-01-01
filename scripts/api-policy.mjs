import ts from "typescript";
import { readFileSync, readdirSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";

export function callers() {
  const manual = {},
    typed = [],
    transports = [];
  for (const root of ["lib", "components", "app"]) {
    const base = "nextjsfrontend/" + root;
    for (const file of readdirSync(base, { recursive: true }).sort()) {
      if (!/\.tsx?$/.test(file)) continue;
      const path = root + "/" + file.replaceAll("\\", "/");
      const source = readFileSync(base + "/" + file, "utf8");
      if (!/\b(?:fetch|request|contractRequest)\b/.test(source)) continue;
      const tree = ts.createSourceFile(
        path,
        source,
        ts.ScriptTarget.Latest,
        true,
      );
      function visit(node) {
        if (ts.isCallExpression(node)) {
          const name = node.expression.getText(tree);
          if (
            name === "fetch" ||
            name === "window.fetch" ||
            name === "globalThis.fetch"
          ) {
            transports.push(path + " " + node.arguments[0].getText(tree));
          }
          if (name === "contractRequest" || name === "request") {
            const method = ts.findAncestor(node, ts.isMethodDeclaration);
            const owner = method?.name.getText(tree) ?? "<module>";
            if (name === "contractRequest") typed.push(path + "#" + owner);
            else if (
              path !== "lib/api/contract-client.ts" ||
              node.typeArguments
            ) {
              (manual[path] ??= []).push(owner);
            }
          }
        }
        ts.forEachChild(node, visit);
      }
      visit(tree);
    }
  }
  for (const names of Object.values(manual)) names.sort();
  return { manual, typed: typed.sort(), transports: transports.sort() };
}

export function exceptions(report, calls) {
  return {
    manual: calls.manual,
    transports: calls.transports,
    excluded: report.excluded,
    looseFields: report.rows
      .flatMap((row) => row.unresolved)
      .sort((a, b) => a.field.localeCompare(b.field, "en")),
    special: report.rows
      .filter((row) => !row.media.includes("application/json"))
      .map((row) => row.id)
      .sort(),
  };
}

export function enforce(actual, approved) {
  for (const key of Object.keys(actual)) {
    if (!isDeepStrictEqual(actual[key], approved[key])) {
      throw Error(
        "Unreviewed API exception in " +
          key +
          ". Compare output/api/inventory.json with docs/api-exceptions.json.",
      );
    }
  }
}
