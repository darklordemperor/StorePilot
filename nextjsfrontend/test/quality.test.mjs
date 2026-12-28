import { strict as assert } from "node:assert";
import { test } from "node:test";
import { emptyForm, productChanges } from "../app/dashboard/products/product-form.ts";

test("editing equivalent prices does not send a price or a reason", () => {
  const original = { ...emptyForm, price: "10.00" };
  const patch = productChanges({ ...original, price: "10" }, original, "reason");
  assert.equal(JSON.stringify(patch), "{}");
});

test("editing variants and price sends only the changed fields", () => {
  const patch = productChanges({ ...emptyForm, price: "10", variantColor: " blue " }, emptyForm, " sale ");
  assert.deepEqual(JSON.parse(JSON.stringify(patch)), {
    price: 10, priceChangeReason: "sale", variantAttributes: { color: "blue" },
  });
});
