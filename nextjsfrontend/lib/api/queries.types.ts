import type { StockCount } from "./stock.types";
import type { operations } from "../../contracts/storepilot";

type ListQuery<K extends keyof operations> = NonNullable<operations[K]["parameters"]["query"]>;
export type PaginationQuery = ListQuery<"InventoryController_findAll">;
export type ProductQuery = ListQuery<"ProductsController_findAll">;
/** low: only products to reorder. attention: those first, then the least stock. */
export type StockLevelQuery = PaginationQuery & { view?: "all" | "low" | "attention"; productId?: string };
export type SalesOrderQuery = ListQuery<"SalesOrdersController_findAll">;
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
