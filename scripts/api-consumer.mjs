import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { catalogApi } from "../nextjsfrontend/lib/api/catalog.ts";
import { ApiError, apiMessageKey } from "../nextjsfrontend/lib/api-error.ts";
import { clearResourceCache } from "../nextjsfrontend/lib/resource-cache.ts";

const { storeId, other, responses } = JSON.parse(readFileSync(0, "utf8"));
const token = "replay-only";
const path = "/categories";
const input = { name: "Tea", storeId };
const id = responses[1].body.id;
const changes = { name: "Coffee" };
const calls = [
  ["GET", path],
  ["POST", path, input],
  ["GET", path],
  ["POST", path, { ...input, storeId: "bad" }],
  ["POST", path, { ...input, storeId: other }],
  ["PATCH", path + "/" + id, changes],
  ["DELETE", path + "/" + id],
];
function checkCategory(row, name) {
  assert.equal(typeof row.id, "string");
  assert.equal(row.id, id);
  assert.equal(row.name, name);
  assert.equal(row.storeId, storeId);
  assert.equal(row.description, null);
  for (const key of ["createdAt", "updatedAt"])
    assert.ok(Number.isFinite(Date.parse(row[key])));
}

let index = 0;
globalThis.fetch = async (url, init) => {
  const [verb, suffix, body] = calls[index];
  const { status, reference, body: payload } = responses[index++];
  assert.ok(url.endsWith(suffix));
  assert.equal(init.method, verb);
  assert.equal(init.headers.get("Authorization"), "Bearer " + token);
  assert.deepEqual(init.body ? JSON.parse(init.body) : undefined, body);
  return Response.json(payload, {
    status,
    headers: reference ? { "X-Error-Id": reference } : {},
  });
};

assert.deepEqual(await catalogApi.categories(token), []);
checkCategory(await catalogApi.createCategory(token, input), "Tea");
const rows = await catalogApi.categories(token);
assert.equal(rows.length, 1);
checkCategory(rows[0], "Tea");
for (const [store, status, key] of [
  ["bad", 400, "apiInvalid"],
  [other, 403, "apiDenied"],
]) {
  const captured = responses[index];
  assert.ok(captured.reference);
  assert.equal(captured.body.statusCode, status);
  assert.ok(captured.body.code);
  await assert.rejects(
    catalogApi.createCategory(token, { ...input, storeId: store }),
    (error) =>
      error instanceof ApiError &&
      error.status === status &&
      error.reference === captured.reference &&
      error.code === captured.body.code &&
      apiMessageKey(error) === key,
  );
}
checkCategory(await catalogApi.updateCategory(token, id, changes), "Coffee");
checkCategory(await catalogApi.deleteCategory(token, id), "Coffee");
assert.equal(index, 7);

// Replay a deliberately incompatible capture through the same consumer assertion.
clearResourceCache();
index = 2;
responses[index].body[0].id = 123;
const drift = await catalogApi.categories(token);
assert.throws(() => checkCategory(drift[0], "Tea"), assert.AssertionError);
console.log("7 responses verified, drift rejected");
