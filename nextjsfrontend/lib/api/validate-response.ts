// Only fixed operation labels are safe to expose. Never echo payloads or URL parameters.
function check(valid: unknown, operation: string): asserts valid {
  if (!valid) throw new TypeError("Invalid API response: " + operation);
}

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function text(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function units(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function money(value: unknown) {
  return text(value) && /^\d+(?:\.\d+)?$/.test(value);
}

function timestamp(value: unknown) {
  return text(value) && value.endsWith("Z") && Number.isFinite(Date.parse(value));
}

export function validateCheckout(row: unknown) {
  const label = "sales-order";
  check(record(row) && text(row.id) && text(row.storeId) && text(row.branchId) &&
    text(row.orderNumber) && timestamp(row.createdAt) && text(row.status) &&
    ["DRAFT", "COMPLETED", "CANCELLED", "REFUNDED"].includes(row.status) &&
    money(row.totalAmount) && money(row.refundedAmount) &&
    (row.customerId === null || text(row.customerId)) &&
    (row.userId === null || text(row.userId)), label);
  check(Array.isArray(row.items) && row.items.every((item: unknown) =>
    record(item) && text(item.id) && text(item.productId) &&
    units(item.quantity) && item.quantity > 0 && units(item.refundedQuantity) &&
    item.refundedQuantity <= item.quantity && money(item.unitPrice) && money(item.lineTotal)), label);
}

function stockRow(row: unknown): row is Record<string, unknown> {
  return record(row) && text(row.productId) && text(row.branchId) && units(row.quantity);
}

export function validateInventory(rows: unknown) {
  check(Array.isArray(rows) && rows.every((row: unknown) =>
    stockRow(row) && text(row.id) && timestamp(row.updatedAt) &&
    record(row.product) && row.product.id === row.productId &&
    record(row.branch) && row.branch.id === row.branchId), "inventory");
}

export function validateLevels(page: unknown) {
  check(record(page) && typeof page.hasMore === "boolean" && Array.isArray(page.items) &&
    page.items.every((row: unknown) => stockRow(row) && text(row.product) && text(row.sku) &&
      text(row.branch) && money(row.price) && units(row.minimum) && units(row.target) &&
      units(row.needed) && typeof row.isLow === "boolean" &&
      typeof row.isActive === "boolean" && typeof row.isArchived === "boolean"), "stock-levels");
}
