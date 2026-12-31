import type { StockCount } from "./stock.types";
import type { SalesOrder } from "./sales.types";

export type PaginationQuery = {
  limit?: number;
  offset?: number;
  page?: number;
  cursor?: string;
  search?: string;
  storeId?: string;
  branchId?: string;
};

export type ProductQuery = PaginationQuery & {
  view?: "current" | "archived";
  categoryId?: string;
  usableAs?: "parent" | "component";
};
/** low: only products to reorder. attention: those first, then the least stock. */
export type StockLevelQuery = PaginationQuery & { view?: "all" | "low" | "attention"; productId?: string };
export type SalesOrderQuery = PaginationQuery & { status?: SalesOrder["status"] };
export type PurchaseOrderQuery = PaginationQuery & { view?: "awaiting" | "received" | "cancelled" };
export type StockCountQuery = PaginationQuery & { status?: StockCount["status"] };
export type CustomerDirectoryQuery = PaginationQuery & { segmentId?: string };

export type ActivityCategory =
  | "SALES"
  | "REFUNDS"
  | "TRANSFERS"
  | "ADJUSTMENTS"
  | "PURCHASES"
  | "COUNTS"
  | "CATALOG"
  | "ROLES"
  | "SHIFTS";
export type ActivityQuery = PaginationQuery & {
  category?: ActivityCategory;
  startDate?: string;
  endDate?: string;
};
