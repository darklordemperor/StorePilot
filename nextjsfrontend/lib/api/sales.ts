import { validateCheckout } from "./validate-response.ts";
import { contractRequest } from "./contract-client.ts";
import { ensureSuccess } from "../api-error.ts";
import { API_URL, request, toQueryString } from "./client.ts";
import type { PaginationQuery, SalesOrderQuery } from "./queries.types";
import type {
  SalesOrder,
  SalesOrderDetail,
  SalesRefundQuantity,
  SalesOrderReportQuery,
  SalesOrderReportRow,
  UpdateDraftItemsInput,
  CreateSalesOrderInput,
  PromoCode,
  CreatePromoCodeInput,
  HeldCartInput,
  HeldCart,
  PublicReceiptResponse,
} from "./sales.types";

export const salesApi = {
  salesOrders(accessToken: string, query?: SalesOrderQuery, signal?: AbortSignal) {
    return contractRequest("/sales-orders", "get", { accessToken, query, signal });
  },
  salesOrder(accessToken: string, id: string) {
    return request<SalesOrderDetail>(`/sales-orders/${id}`, { accessToken, cacheRead: false });
  },
  salesOrderSummary(accessToken: string) {
    return contractRequest("/sales-orders/summary", "get", { accessToken });
  },
  salesOrderReport(accessToken: string, query: SalesOrderReportQuery) {
    const params = new URLSearchParams(toQueryString(query));
    params.set("startDate", query.startDate);
    params.set("endDate", query.endDate);
    return request<SalesOrderReportRow[]>(`/sales-orders/report?${params}`, {
      accessToken,
      cacheRead: false,
    });
  },
  async salesOrderReportStream(accessToken: string, query: SalesOrderReportQuery): Promise<Blob> {
    const params = new URLSearchParams(toQueryString(query));
    params.set("startDate", query.startDate);
    params.set("endDate", query.endDate);
    const response = await fetch(`${API_URL}/sales-orders/report/stream?${params}`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    await ensureSuccess(response);
    return response.blob();
  },
  heldCarts(accessToken: string, query?: PaginationQuery) {
    return request<HeldCart[]>(`/held-carts${toQueryString(query)}`, { accessToken });
  },
  holdCart(accessToken: string, input: HeldCartInput) {
    return request<HeldCart>("/held-carts", { method: "POST", accessToken, body: JSON.stringify(input) });
  },
  takeHeldCart(accessToken: string, id: string) {
    return request<HeldCart>(`/held-carts/${id}`, { method: "DELETE", accessToken });
  },
  createSalesOrder(accessToken: string, input: CreateSalesOrderInput) {
    return request<SalesOrder>("/sales-orders", {
      validate: validateCheckout,
      method: "POST",
      accessToken,
      body: JSON.stringify(input),
    });
  },
  updateSalesOrder(accessToken: string, id: string, input: Partial<SalesOrder> & { giftCardCode?: string }) {
    return request<SalesOrder>(`/sales-orders/${id}`, {
      validate: validateCheckout,
      method: "PATCH",
      accessToken,
      body: JSON.stringify(input),
    });
  },
  refundSalesOrder(
    accessToken: string,
    id: string,
    refundId: string,
    items: SalesRefundQuantity[],
    options?: { refundToGiftCard?: boolean; giftCardCode?: string },
  ) {
    return request<SalesOrderDetail & { issuedGiftCardCode?: string }>(`/sales-orders/${id}/refunds`, {
      method: "POST",
      accessToken,
      body: JSON.stringify({
        refundId,
        items,
        ...(options?.refundToGiftCard ? { refundToGiftCard: true } : {}),
        ...(options?.giftCardCode ? { giftCardCode: options.giftCardCode } : {}),
      }),
    });
  },
  updateDraftItems(accessToken: string, id: string, input: UpdateDraftItemsInput) {
    return request<SalesOrderDetail>(`/sales-orders/${id}/draft-items`, {
      method: "PATCH",
      accessToken,
      body: JSON.stringify(input),
    });
  },
  deleteSalesOrder(accessToken: string, id: string) {
    return request<SalesOrder>(`/sales-orders/${id}`, {
      method: "DELETE",
      accessToken,
    });
  },
  promoCodes(accessToken: string, query?: PaginationQuery) {
    return request<PromoCode[]>(`/promo-codes${toQueryString(query)}`, { accessToken });
  },
  createPromoCode(accessToken: string, input: CreatePromoCodeInput) {
    return request<PromoCode>("/promo-codes", {
      method: "POST",
      accessToken,
      body: JSON.stringify(input),
    });
  },
  updatePromoCode(
    accessToken: string,
    id: string,
    input: { isActive?: boolean; description?: string; maxUses?: number | null },
  ) {
    return request<PromoCode>(`/promo-codes/${id}`, {
      method: "PATCH",
      accessToken,
      body: JSON.stringify(input),
    });
  },
  validatePromoCode(accessToken: string, input: { storeId: string; code: string; subtotal: number }) {
    return request<{
      promoCodeId: string;
      code: string;
      type: "PERCENTAGE" | "FIXED";
      value: string;
      discountAmount: string;
    }>("/promo-codes/validate", { method: "POST", accessToken, body: JSON.stringify(input) });
  },
  deletePromoCode(accessToken: string, id: string) {
    return request<PromoCode>(`/promo-codes/${id}`, { method: "DELETE", accessToken });
  },
  /** Products an order can contain. `quantity` is the stock at the branch. */
  publicReceipt(token: string) {
    return request<PublicReceiptResponse>(`/public/receipts/${encodeURIComponent(token)}`, {
      cacheRead: false,
    });
  },
};
