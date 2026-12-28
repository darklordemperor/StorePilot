import { ensureSuccess, ApiError } from "../lib/api-error.ts";
import { parseSession, parseRegistration, parseAuthUser } from "../lib/auth-response.ts";
import { priceOrderLines, orderSubtotal, maxOrderQuantity } from "../app/dashboard/sales-orders/order-line-data.ts";
import { splitAmounts, usesGiftCard } from "../app/dashboard/sales-orders/order-payment.ts";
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

test("both editors sum cents and split only when both amounts are positive and final", () => {
  assert.equal(orderSubtotal([{ cents: 101 }, { cents: 202 }]), 3.03);
  assert.deepEqual(splitAmounts(10, true, "2.339", true), { primaryAmount: 7.66, secondaryAmount: 2.34, validSplit: true });
  for (const value of ["-1", "0", "10", "11"]) assert.equal(splitAmounts(10, true, value, true).validSplit, false);
  assert.equal(splitAmounts(10, true, "2", false).validSplit, false);
  assert.equal(splitAmounts(10, false, "2", false).secondaryAmount, 0);
});

test("secondary gift card is ignored unless split payments are enabled", () => {
  const form = { paymentMethod: "CASH", secondaryPaymentMethod: "GIFT_CARD", splitPayment: false };
  assert.equal(usesGiftCard(form), false);
  assert.equal(usesGiftCard({ ...form, splitPayment: true }), true);
  assert.equal(usesGiftCard({ ...form, paymentMethod: "GIFT_CARD" }), true);
});

const user = { id: "u", email: "u@example.test", name: null, isBanned: false, role: "STAFF", createdAt: "2026-01-01T00:00:00Z" };
test("session parser keeps only the public user contract and supports confirmation", () => {
  const result = parseSession({ accessToken: "fixture", user: { ...user, passwordHash: "private" }, refreshToken: "private" });
  assert.equal(result.user.role, "STAFF");
  assert.ok(!JSON.stringify(result).includes("private"));
  assert.deepEqual(parseRegistration({ confirmationRequired: true }), { confirmationRequired: true });
  for (const role of ["OWNER", "MANAGER", "STAFF"]) assert.equal(parseAuthUser({ ...user, role }).role, role);
});

test("invalid credentials and malformed profiles fail before entering client state", () => {
  for (const bad of [null, [], { ...user, role: "ADMIN" }, { ...user, isBanned: 0 }, { ...user, storeId: 123 },
    { ...user, createdAt: "bad" }, { ...user, totpEnabled: "yes" }, { ...user, id: "" }]) {
    assert.throws(() => parseSession({ accessToken: "fixture", user: bad }), TypeError);
  }
  assert.throws(() => parseSession({ accessToken: " ", user }), TypeError);
  assert.throws(() => parseRegistration({ confirmationRequired: false }), TypeError);
});

test("HTTP status and error reference survive malformed or mixed API bodies", async () => {
  const error = Response.json({ statusCode: 200, message: ["bad", 4, null, "field"], code: "INVALID", path: "/sale?token=secret" },
    { status: 400, headers: { "X-Error-Id": "ref" } });
  await assert.rejects(ensureSuccess(error), { name: "ApiError", status: 400, message: "bad, field", code: "INVALID", path: "/sale", reference: "ref" });
  await assert.rejects(ensureSuccess(new Response("<html>", {status: 502})), {message: "Request failed", status: 502});
  await assert.rejects(ensureSuccess(Response.json({message: "Denied"}, {status: 403})), ApiError);
});

test("checking a successful response does not consume JSON or CSV", async () => {
  for (const body of ["{}", "one,two"]) {
    const response = new Response(body);
    await ensureSuccess(response);
    assert.equal(await response.text(), body);
  }
});

test("stock, quantity bounds and saved prices are preserved when repricing drafts", () => {
  const products = new Map([["tea", { price: 2.5, quantity: 2 }]]);
  const line = { key: "new", productId: "tea", quantity: "3" };
  const [sale] = priceOrderLines([line], products, true);
  assert.equal(sale.insufficient, true);
  assert.equal(sale.cents, 750);
  const [saved] = priceOrderLines([{ ...line, savedItem: { unitPrice: 3.3333 } }], products);
  assert.equal(saved.cents, 1000);
  assert.equal(saved.insufficient, false);
  for (const quantity of ["0", "1.5", String(maxOrderQuantity + 1)]) {
    assert.equal(priceOrderLines([{ ...line, quantity }], products)[0].valid, false);
  }
  assert.equal(priceOrderLines([{ ...line, productId: "missing" }], products)[0].cents, 0);
});

test("optional profile values and empty errors are validated", async () => {
  const profile = { ...user, storeId: null, name: "Test", branchId: "b", totpEnabled: true };
  assert.equal(parseRegistration({ accessToken: "fixture", user: profile }).user.branchId, "b");
  assert.equal(parseAuthUser(profile).totpEnabled, true);
  for (const body of [null, { message: [] }, { message: "  " }]) {
    await assert.rejects(ensureSuccess(Response.json(body, { status: 409 })), { message: "Request failed" });
  }
});

test("cost, identifiers and size are mapped independently of a price change", () => {
  const fields = { name: "shirt", sku: "S", barcode: "0123", preferredSupplierId: "s", categoryId: "c" };
  const form = { ...emptyForm, ...fields, imageUrl: " /shirt.jpg ", cost: "2.50", variantSize: " M " };
  assert.deepEqual(JSON.parse(JSON.stringify(productChanges(form, emptyForm, " restocked "))), {
    ...fields, imageUrl: "/shirt.jpg", cost: 2.5, priceChangeReason: "restocked", variantAttributes: { size: "M" },
  });
  const cleared = { ...form, barcode: "", preferredSupplierId: "", categoryId: "", imageUrl: " " };
  assert.equal(JSON.stringify(productChanges(cleared, form, "")), "{}");
});
