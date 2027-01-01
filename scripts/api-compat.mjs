import { isDeepStrictEqual as equal } from "node:util";
import { operations } from "../nestbackend/scripts/api-inventory.mjs";

function resolve(doc, node) {
  const seen = new Set();
  while (node?.$ref) {
    const ref = node.$ref;
    if (!ref.startsWith("#/") || seen.has(ref))
      throw Error("Unsupported reference " + ref);
    seen.add(ref);
    node = ref
      .slice(2)
      .split("/")
      .reduce((obj, key) => obj?.[key], doc);
    if (!node) throw Error("Missing reference " + ref);
  }
  return node;
}

const constraints = [
  "minimum",
  "maximum",
  "exclusiveMinimum",
  "exclusiveMaximum",
  "minLength",
  "maxLength",
  "minItems",
  "maxItems",
  "minProperties",
  "maxProperties",
  "pattern",
  "multipleOf",
  "uniqueItems",
];

function narrower(key, old, next, input) {
  if (equal(old, next)) return false;
  if (next === undefined) return !input;
  if (old === undefined) return input;
  if (key.startsWith("min")) return input ? next > old : next < old;
  if (key.startsWith("max")) return input ? next < old : next > old;
  return true;
}

export function breakingChanges(base, proposed) {
  const issues = new Set();
  const report = (location, reason) => issues.add(location + ": " + reason);
  const left = (node) => resolve(base, node);
  const right = (node) => resolve(proposed, node);

  function compare(before, after, path, input, stack = new Map()) {
    const a = left(before);
    const b = right(after);
    if (!a || !b) {
      if (a !== b) report(path, "schema changed");
      return;
    }
    if (stack.get(a) === b) return; // recursive JSON schemas
    const parents = new Map(stack).set(a, b);
    const child = (x, y, key) =>
      compare(x, y, path + "." + key, input, parents);
    if (a.type !== b.type || a.format !== b.format)
      report(path, "type or format changed");
    if (input ? a.nullable && !b.nullable : !a.nullable && b.nullable)
      report(path, "nullability");
    const [source, target] = input ? [a, b] : [b, a];
    if (
      target.enum &&
      (!source.enum || source.enum.some((v) => !target.enum.includes(v)))
    )
      report(path, "enum incompatible");
    for (const key of constraints) {
      if (narrower(key, a[key], b[key], input))
        report(path, key + " incompatible");
    }
    for (const name of target.required ?? []) {
      if (!source.required?.includes(name))
        report(
          path + "." + name,
          input ? "now required" : "no longer guaranteed",
        );
    }
    for (const [name, schema] of Object.entries(a.properties ?? {})) {
      if (!Object.hasOwn(b.properties ?? {}, name))
        report(path + "." + name, "property removed");
      else child(schema, b.properties[name], name);
    }
    if (a.items || b.items) child(a.items, b.items, "items");
    if (
      typeof a.additionalProperties === "object" &&
      typeof b.additionalProperties === "object"
    ) {
      child(a.additionalProperties, b.additionalProperties, "*");
    } else if (
      (target.additionalProperties === false &&
        source.additionalProperties !== false) ||
      (typeof target.additionalProperties === "object" &&
        source.additionalProperties !== false)
    ) {
      report(path, "additional properties restricted");
    }
    for (const key of ["anyOf", "oneOf", "allOf", "not"]) {
      const old = a[key],
        next = b[key];
      if (Array.isArray(old) && old.length === next?.length) {
        old.forEach((item, i) => child(item, next[i], key + i));
      } else if (!equal(old, next)) report(path, key + " changed");
    }
  }

  function content(a, b, path, input) {
    for (const [media, value] of Object.entries(a?.content ?? {})) {
      if (!b?.content?.[media]) report(path, media + " removed");
      else
        compare(
          value.schema,
          b.content[media].schema,
          path + " " + media,
          input,
        );
    }
  }

  const proposedRoutes = new Map(
    operations(proposed).map((row) => [row.method + " " + row.path, row]),
  );
  for (const old of operations(base)) {
    const key = old.method + " " + old.path;
    const next = proposedRoutes.get(key);
    if (!next) {
      report(key, "operation removed");
      continue;
    }
    if (old.id !== next.id) report(key, "operationId changed");
    const params = (row, deref) =>
      new Map(row.params.map(deref).map((p) => [p.in + "." + p.name, p]));
    const a = params(old, left),
      b = params(next, right);
    for (const [name, p] of a) {
      if (!b.has(name)) report(key + " " + name, "parameter removed");
      else compare(p.schema, b.get(name).schema, key + " " + name, true);
    }
    for (const [name, p] of b) {
      if (p.required && !a.get(name)?.required)
        report(key + " " + name, "required parameter");
    }
    const body = left(old.op.requestBody),
      replacement = right(next.op.requestBody);
    if (replacement?.required && !body?.required)
      report(key, "body now required");
    if (body && !replacement) report(key, "body removed");
    content(body, replacement, key + " input", true);
    for (const [status, response] of Object.entries(old.op.responses)) {
      const current = right(next.op.responses[status]);
      const location = key + " response " + status;
      if (!current) {
        report(location, "status removed");
        continue;
      }
      const original = left(response);
      content(original, current, location, false);
      for (const [name, header] of Object.entries(original.headers ?? {})) {
        if (!current.headers?.[name])
          report(location, name + " header removed");
        else
          compare(
            left(header).schema,
            right(current.headers[name]).schema,
            location + " " + name,
            false,
          );
      }
    }
  }
  return [...issues].sort();
}
