import type { AuthResponse } from "../auth";
import type { Branch, Product } from "./catalog.types";
import type { Supplier } from "./supply.types";

export type InventoryStock = {
  id: string;
  quantity: number;
  productId: string;
  branchId: string;
  product?: Product;
  branch?: Branch;
  updatedAt: string;
};

export type InventoryReorderRuleInput = {
  productId: string;
  branchId: string;
  minimum: number;
  target: number;
};

/** Stock of a product at a branch, with the levels that say when to reorder. */
export type StockLevel = {
  productId: string;
  branchId: string;
  product: string;
  sku: string;
  branch: string;
  price: string;
  quantity: number;
  minimum: number;
  target: number;
  needed: number;
  isLow: boolean;
  isActive: boolean;
  isArchived: boolean;
};

export type StockSummary = { value: string; units: number; lowCount: number };

export const stockLossReasons = ["DAMAGED", "EXPIRED", "LOST", "SUPPLIER_RETURN"] as const;

/** Why stock left without a sale. */
export type StockLossReason = (typeof stockLossReasons)[number];

type StockLossTotals = { reason: StockLossReason; units: number; value: string };

export type StockLosses = {
  reasons: StockLossTotals[];
  /** The products that cost the most; `productCount` counts all of them. */
  products: Array<StockLossTotals & { productId: string; product: string; sku: string }>;
  productCount: number;
};

export type StockMovement = {
  reason?: StockLossReason | null;
  supplier?: Pick<Supplier, "id" | "name"> | null;
  stockTransferId?: string | null;
  purchaseReceiptId?: string | null;
  stockCountId?: string | null;
  salesRefundId?: string | null;
  id: string;
  type: "IN" | "OUT" | "ADJUSTMENT" | "SALE" | "RETURN";
  quantity: number;
  note: string | null;
  productId: string;
  branchId: string;
  userId: string | null;
  product?: Product;
  branch?: Branch;
  user?: AuthResponse["user"] | null;
  createdAt: string;
};

export type StockCountDecision = "RECONCILE" | "RECOUNT";

export type StockCount = {
  id: string;
  status: "COUNTING" | "PENDING_REVIEW" | "RECONCILED" | "RECOUNT_REQUIRED";
  branch: Pick<Branch, "id" | "name" | "storeId">;
  createdAt: string;
  submittedAt: string | null;
  reviewedAt: string | null;
  reviewReason: string | null;
  _count: { items: number };
};

export type StockCountDetail = StockCount & {
  openedBy: AuthResponse["user"] | null;
  submittedBy: AuthResponse["user"] | null;
  reviewedBy: AuthResponse["user"] | null;
  items: {
    productId: string;
    product: Pick<Product, "name" | "sku">;
    expected: number;
    counted: number | null;
    variance: number | null;
  }[];
};

export type StockTransferInput = {
  sourceBranchId: string;
  destinationBranchId: string;
  items: Array<{ productId: string; quantity: number }>;
};

export type StockTransfer = Omit<StockTransferInput, "items"> & {
  id: string;
  status: "REQUESTED" | "APPROVED" | "RECEIVED" | "CANCELLED";
  items: Array<{ productId: string; quantity: number; product: Pick<Product, "id" | "name" | "sku"> }>;
  quantity: number;
  sourceBranch: Pick<Branch, "id" | "name">;
  destinationBranch: Pick<Branch, "id" | "name">;
  requestedById: string | null;
  approvedById: string | null;
  receivedById: string | null;
  cancelledById: string | null;
  createdAt: string;
  approvedAt: string | null;
  receivedAt: string | null;
  cancelledAt: string | null;
};

export type CreateStockMovementInput = {
  type: "IN" | "OUT" | "ADJUSTMENT" | "SALE" | "RETURN";
  quantity: number;
  productId: string;
  branchId: string;
  note?: string;
  reason?: StockLossReason;
  supplierId?: string;
};

export type InventoryValuationItem = {
  productId: string;
  sku: string;
  name: string;
  quantity: number;
  unitCost: number;
  unitPrice: number;
  costValue: number;
  retailValue: number;
  potentialMargin: number;
  isDeadStock: boolean;
};

export type InventoryValuationResponse = {
  deadStockDays: number;
  totalUnits: number;
  totalCostValue: number;
  totalRetailValue: number;
  deadStockCount: number;
  deadStockCostValue: number;
  items: InventoryValuationItem[];
};
