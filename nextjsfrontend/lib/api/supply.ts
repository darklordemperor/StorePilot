import { request, toQueryString } from "./client";
import type { PaginationQuery, PurchaseOrderQuery } from "./queries.types";
import type {
  SupplierInput,
  SupplyPlan,
  Supplier,
  PurchaseQuantity,
  CreatePurchaseOrderInput,
  PurchaseOrder,
  PurchaseOrderDetail,
  SupplierScorecardRow,
} from "./supply.types";

export const supplyApi = {
  suppliers(accessToken: string, query?: PaginationQuery) {
    return request<Supplier[]>(`/suppliers${toQueryString(query)}`, { accessToken });
  },
  saveSupplier(accessToken: string, input: SupplierInput, id?: string) {
    const body = id
      ? {
          name: input.name,
          email: input.email,
          phone: input.phone,
          leadTimeDays: input.leadTimeDays,
          minimumOrderUnits: input.minimumOrderUnits,
          packSize: input.packSize,
        }
      : input;
    return request<Supplier>(id ? `/suppliers/${id}` : "/suppliers", {
      method: id ? "PATCH" : "POST",
      accessToken,
      body: JSON.stringify(body),
    });
  },
  archiveSupplier(accessToken: string, id: string) {
    return request<Supplier>(`/suppliers/${id}`, { method: "DELETE", accessToken });
  },
  restoreSupplier(accessToken: string, id: string) {
    return request<Supplier>(`/suppliers/${id}/restore`, { method: "PATCH", accessToken });
  },
  purchaseOrders(accessToken: string, query?: PurchaseOrderQuery) {
    return request<PurchaseOrder[]>(`/purchase-orders${toQueryString(query)}`, { accessToken });
  },
  purchaseOrder(accessToken: string, id: string) {
    return request<PurchaseOrderDetail>(`/purchase-orders/${id}`, { accessToken, cacheRead: false });
  },
  createPurchaseOrder(accessToken: string, input: CreatePurchaseOrderInput) {
    return request<PurchaseOrderDetail>("/purchase-orders", {
      method: "POST",
      accessToken,
      body: JSON.stringify(input),
    });
  },
  receivePurchaseOrder(accessToken: string, id: string, receiptId: string, items: PurchaseQuantity[]) {
    return request<PurchaseOrderDetail>(`/purchase-orders/${id}/receipts`, {
      method: "POST",
      accessToken,
      body: JSON.stringify({ receiptId, items }),
    });
  },
  cancelPurchaseOrder(accessToken: string, id: string, reason?: string) {
    return request<PurchaseOrderDetail>(`/purchase-orders/${id}/cancel`, {
      method: "PATCH",
      accessToken,
      body: JSON.stringify({ reason: reason || undefined }),
    });
  },
  supplyPlan(accessToken: string, params: string) {
    return request<SupplyPlan>(`/supply/plan?${params}`, { accessToken, cacheRead: false });
  },
  confirmSupply(accessToken: string, params: string, quote: string, requestId: string) {
    return request<{ orderIds: string[]; transferId: string | null; total: string }>(
      `/supply/confirm?${params}`,
      {
        accessToken,
        method: "POST",
        body: JSON.stringify({ requestId, quote, confirmed: true }),
      },
    );
  },
  generateLowStockPos(accessToken: string, input: { branchId: string; fallbackSupplierId?: string }) {
    return request<{ createdCount: number; skippedCount: number; orders: PurchaseOrder[] }>(
      "/purchase-orders/generate-low-stock",
      { method: "POST", accessToken, body: JSON.stringify(input) },
    );
  },
  supplierScorecard(accessToken: string, storeId?: string) {
    return request<SupplierScorecardRow[]>(
      `/purchase-orders/supplier-scorecard${storeId ? `?storeId=${encodeURIComponent(storeId)}` : ""}`,
      { accessToken, cacheRead: false },
    );
  },
};
