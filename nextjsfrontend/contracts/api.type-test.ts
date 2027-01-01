import type { components, paths } from "./storepilot";

type ImportBody = paths["/api/products/import"]["post"]["requestBody"]["content"]["application/json"];
const row = { sku: "SKU", name: "Rice", price: 12 };
const valid: ImportBody = { storeId: "example", rows: [row] };
// @ts-expect-error storeId is required
const missing: ImportBody = { rows: [row] };
// @ts-expect-error prices must be numeric
const invalid: components["schemas"]["ImportProductRowDto"] = { ...row, price: "12" };
export type Examples = [typeof valid, typeof missing, typeof invalid];
