import { request, toQueryString } from "./client.ts";
import { validateInventory, validateLevels } from "./validate-response.ts";
import type { PaginationQuery, StockLevelQuery, StockCountQuery } from "./queries.types";
import type {
  InventoryStock,
  InventoryReorderRuleInput,
  StockLevel,
  StockSummary,
  StockLosses,
  StockMovement,
  StockCountDecision,
  StockCount,
  StockCountDetail,
  StockTransferInput,
  StockTransfer,
  CreateStockMovementInput,
  InventoryValuationResponse,
} from "./stock.types";

export const stockApi = {
  inventory(accessToken: string, query?: PaginationQuery) {
    return request<InventoryStock[]>(`/inventory-stock${toQueryString(query)}`, { accessToken, validate: validateInventory });
  },
  /** One page, or every row without a limit. */
  stockLevels(accessToken: string, query?: StockLevelQuery) {
    return request<{ items: StockLevel[]; hasMore: boolean }>(
      `/inventory-stock/levels${toQueryString(query)}`,
      { accessToken, validate: validateLevels },
    );
  },
  stockSummary(accessToken: string, query?: { storeId?: string }) {
    return request<StockSummary>(`/inventory-stock/summary${toQueryString(query)}`, { accessToken });
  },
  saveInventoryReorderRule(accessToken: string, input: InventoryReorderRuleInput) {
    return request<InventoryReorderRuleInput>("/inventory-stock/reorder-rules", {
      method: "PUT",
      accessToken,
      body: JSON.stringify(input),
    });
  },
  stockMovements(accessToken: string, query?: PaginationQuery) {
    return request<StockMovement[]>(`/stock-movements${toQueryString(query)}`, { accessToken });
  },
  stockTransfers(accessToken: string, query?: PaginationQuery) {
    return request<StockTransfer[]>(`/stock-transfers${toQueryString(query)}`, { accessToken });
  },
  stockTransfer(accessToken: string, id: string) {
    return request<StockTransfer>(`/stock-transfers/${id}`, { accessToken });
  },
  createStockTransfer(accessToken: string, input: StockTransferInput) {
    return request<StockTransfer>("/stock-transfers", {
      method: "POST",
      accessToken,
      body: JSON.stringify(input),
    });
  },
  transitionStockTransfer(accessToken: string, id: string, action: "approve" | "receive" | "cancel") {
    return request<StockTransfer>(`/stock-transfers/${id}/${action}`, { method: "PATCH", accessToken });
  },
  stockCounts(accessToken: string, query?: StockCountQuery) {
    return request<StockCount[]>(`/stock-counts${toQueryString(query)}`, { accessToken });
  },
  stockCount(accessToken: string, id: string) {
    return request<StockCountDetail>(`/stock-counts/${id}`, { accessToken, cacheRead: false });
  },
  openStockCount(accessToken: string, branchId: string, productIds: string[]) {
    return request<StockCountDetail>("/stock-counts", {
      method: "POST",
      accessToken,
      body: JSON.stringify({ branchId, productIds }),
    });
  },
  submitStockCount(accessToken: string, id: string, items: { productId: string; counted: number }[]) {
    return request<StockCountDetail>(`/stock-counts/${id}/submit`, {
      method: "PATCH",
      accessToken,
      body: JSON.stringify({ items }),
    });
  },
  reviewStockCount(accessToken: string, id: string, decision: StockCountDecision, reason: string) {
    return request<StockCountDetail>(`/stock-counts/${id}/review`, {
      method: "PATCH",
      accessToken,
      body: JSON.stringify({ decision, reason }),
    });
  },
  stockLosses(
    accessToken: string,
    { storeId, startDate, endDate }: { storeId?: string; startDate: string; endDate: string },
  ) {
    const params = new URLSearchParams({ startDate, endDate });
    if (storeId) params.set("storeId", storeId);
    return request<StockLosses>(`/stock-movements/losses?${params.toString()}`, { accessToken });
  },
  createStockMovement(accessToken: string, input: CreateStockMovementInput) {
    return request<StockMovement>("/stock-movements", {
      method: "POST",
      accessToken,
      body: JSON.stringify(input),
    });
  },
  inventoryValuation(accessToken: string, query?: { storeId?: string; deadStockDays?: number }) {
    const params = new URLSearchParams();
    if (query?.storeId) params.set("storeId", query.storeId);
    if (query?.deadStockDays) params.set("deadStockDays", String(query.deadStockDays));
    const qs = params.toString();
    return request<InventoryValuationResponse>(`/statistics/inventory-valuation${qs ? `?${qs}` : ""}`, {
      accessToken,
      cacheRead: false,
    });
  },
};
