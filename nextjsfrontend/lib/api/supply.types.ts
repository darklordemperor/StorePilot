import type { Branch, Product } from "./catalog.types";

export type SupplierInput = {
  storeId: string;
  name: string;
  email: string | null;
  phone: string | null;
  leadTimeDays?: number;
  minimumOrderUnits?: number;
  packSize?: number;
};
export type SupplyPlan = {
  branchId: string;
  sourceBranchId?: string;
  start: string;
  until: string;
  timezone: string;
  total: string;
  quote: string;
  hasNext: boolean;
  orders: { supplierId: string; total: string }[];
  transfers: { productId: string; quantity: number }[];
  items: {
    productId: string;
    sku: string;
    quantity: number;
    abc: string | null;
    trigger: number;
    supplier: {
      id: string;
      name: string;
      minimumOrderUnits: number;
      packSize: number;
      samples: number;
      p95Days: number | null;
      otifPct: number | null;
    } | null;
    flow?: { ordered: number; eta: string | null; inbound: number; outbound: number; late: number };
    kpi: {
      sold: number | null;
      observedDays: number;
      xyz: string | null;
      ledgerBalance: number;
      daysCover: number | null;
      dio: number | null;
      turnover: number | null;
      stockoutPct: number | null;
      carryingCost: string | null;
      overstock: number | null;
    };
    policy: { mode: string; buffer: number; fixed: number; leadDays: number };
    transfer: { quantity: number; floor: number; fee: string };
    purchase: { quantity: number; eoq: number };
    comparison: { folds: number; dynamicShort: number; fixedShort: number } | null;
    atRisk: boolean;
    projectedArrival: string;
    unitCost: string;
    estimatedCost: string;
    issue: "BUDGET" | "LEDGER_MISMATCH" | "CHECK_SUPPLIER_COST_OR_LIMIT" | null;
  }[];
};
export type Supplier = SupplierInput & { id: string; archivedAt?: string | null; leadTimeDays?: number };
export type PurchaseQuantity = { productId: string; quantity: number };
export type CreatePurchaseOrderInput = {
  orderNumber: string;
  branchId: string;
  supplierId: string;
  items: (PurchaseQuantity & { unitCost: number })[];
};

export type PurchaseOrder = {
  promisedDays?: number | null;
  id: string;
  orderNumber: string;
  status: "ORDERED" | "PARTIALLY_RECEIVED" | "RECEIVED" | "CANCELLED";
  branch: Pick<Branch, "id" | "name" | "storeId">;
  supplier: Pick<Supplier, "id" | "name"> & { leadTimeDays?: number };
  remainingQuantity: number;
  totalAmount: string;
  cancelledAt?: string | null;
  cancelReason?: string | null;
  createdAt: string;
};

export type PurchaseOrderDetail = PurchaseOrder & {
  items: (PurchaseQuantity & {
    product: Pick<Product, "id" | "name" | "sku">;
    receivedQuantity: number;
    unitCost: string;
  })[];
  receipts: { id: string; createdAt: string; items: PurchaseQuantity[] }[];
};

export type SupplierScorecardRow = {
  supplierId: string;
  supplierName: string;
  leadTimeDays: number;
  orderCount: number;
  openOrders: number;
  cancelledOrders: number;
  totalSpend: number;
  fulfillmentPct: number;
  onTimeRatePct: number | null;
};
