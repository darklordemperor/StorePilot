import { request, toQueryString } from "./client";
import type { PaginationQuery } from "./queries.types";
import type {
  FinanceList,
  FinanceReview,
  FinanceFinding,
  CashShiftMovement,
  CashShift,
  CashShiftZReport,
  ExpenseCategory,
  Expense,
  CreateExpenseInput,
  UpdateExpenseInput,
  GiftCard,
  CreateGiftCardInput,
  CurrencyRate,
  ConsolidatedPnlResponse,
} from "./finance.types";

export const financeApi = {
  finance(
    accessToken: string,
    storeId: string,
    branchId: string,
    startDate: string,
    endDate: string,
    page: number,
  ) {
    const params = new URLSearchParams({ storeId, page: String(page), limit: "12" });
    if (branchId) params.set("branchId", branchId);
    if (startDate) params.set("startDate", startDate);
    if (endDate) params.set("endDate", endDate);
    return request<FinanceList>(`/finance?${params}`, { accessToken, cacheRead: false });
  },
  financeDetail(accessToken: string, storeId: string, id: string, page: number) {
    return request<FinanceFinding & { reviews: FinanceReview[]; hasNext: boolean }>(
      `/finance/${id}${toQueryString({ storeId, page, limit: 10 })}`,
      { accessToken, cacheRead: false },
    );
  },
  reviewFinance(accessToken: string, storeId: string, id: string, version: number, note: string) {
    return request<FinanceReview>(`/finance/${id}/reviews${toQueryString({ storeId })}`, {
      accessToken,
      method: "POST",
      body: JSON.stringify({ version, note }),
    });
  },
  refundDay(accessToken: string, storeId: string, date: string, page: number) {
    const params = new URLSearchParams({ storeId, date, page: String(page), limit: "20" });
    return request<{
      hasMore: boolean;
      items: { id: string; orderNumber: string; full: boolean; amount: string }[];
    }>(`/statistics/refund-day?${params}`, { accessToken, cacheRead: false });
  },
  cashShifts(
    accessToken: string,
    query?: PaginationQuery & { status?: "OPEN" | "CLOSED"; needsReview?: boolean },
  ) {
    return request<CashShift[]>(`/cash-shifts${toQueryString(query)}`, { accessToken });
  },
  expenses(
    accessToken: string,
    query?: PaginationQuery & { category?: ExpenseCategory; startDate?: string; endDate?: string },
  ) {
    const params = new URLSearchParams(
      toQueryString(
        query ? { ...query, category: undefined, startDate: undefined, endDate: undefined } : undefined,
      ).replace(/^\?/, ""),
    );
    if (query?.category) params.set("category", query.category);
    if (query?.startDate) params.set("startDate", query.startDate);
    if (query?.endDate) params.set("endDate", query.endDate);
    const qs = params.toString();
    return request<Expense[]>(`/expenses${qs ? `?${qs}` : ""}`, { accessToken });
  },
  createExpense(accessToken: string, input: CreateExpenseInput) {
    return request<Expense>("/expenses", { method: "POST", accessToken, body: JSON.stringify(input) });
  },
  updateExpense(accessToken: string, id: string, input: UpdateExpenseInput) {
    return request<Expense>(`/expenses/${id}`, { method: "PATCH", accessToken, body: JSON.stringify(input) });
  },
  deleteExpense(accessToken: string, id: string) {
    return request<Expense>(`/expenses/${id}`, { method: "DELETE", accessToken });
  },
  giftCards(accessToken: string, query?: PaginationQuery) {
    return request<GiftCard[]>(`/gift-cards${toQueryString(query)}`, { accessToken });
  },
  lookupGiftCard(accessToken: string, storeId: string, code: string) {
    return request<{
      id: string;
      code: string;
      balance: string;
      isActive: boolean;
      expiresAt: string | null;
      isExpired: boolean;
    }>(`/gift-cards/lookup?storeId=${encodeURIComponent(storeId)}&code=${encodeURIComponent(code)}`, {
      accessToken,
      cacheRead: false,
    });
  },
  createGiftCard(accessToken: string, input: CreateGiftCardInput) {
    return request<GiftCard>("/gift-cards", { method: "POST", accessToken, body: JSON.stringify(input) });
  },
  redeemGiftCard(
    accessToken: string,
    input: { storeId: string; code: string; amount: number; salesOrderId?: string; note?: string },
  ) {
    return request<GiftCard>("/gift-cards/redeem", {
      method: "POST",
      accessToken,
      body: JSON.stringify(input),
    });
  },
  adjustGiftCard(accessToken: string, id: string, input: { amount: number; note?: string }) {
    return request<GiftCard>(`/gift-cards/${id}/adjust`, {
      method: "POST",
      accessToken,
      body: JSON.stringify(input),
    });
  },
  topUpGiftCard(accessToken: string, id: string, input: { amount: number; note?: string }) {
    return request<GiftCard>(`/gift-cards/${id}/top-up`, {
      method: "POST",
      accessToken,
      body: JSON.stringify(input),
    });
  },
  setGiftCardStatus(accessToken: string, id: string, isActive: boolean) {
    return request<GiftCard>(`/gift-cards/${id}/status`, {
      method: "PATCH",
      accessToken,
      body: JSON.stringify({ isActive }),
    });
  },
  openCashShift(accessToken: string, input: { branchId: string; openingFloat: number; note?: string }) {
    return request<CashShift>("/cash-shifts/open", {
      method: "POST",
      accessToken,
      body: JSON.stringify(input),
    });
  },
  closeCashShift(accessToken: string, id: string, input: { countedCash: number; note?: string }) {
    return request<CashShift>(`/cash-shifts/${id}/close`, {
      method: "PATCH",
      accessToken,
      body: JSON.stringify(input),
    });
  },
  reviewCashShift(accessToken: string, id: string, note?: string) {
    return request<CashShift>(`/cash-shifts/${id}/review`, {
      method: "PATCH",
      accessToken,
      body: JSON.stringify({ note }),
    });
  },
  addCashShiftMovement(
    accessToken: string,
    id: string,
    input: { type: "CASH_IN" | "CASH_OUT" | "SAFE_DROP"; amount: number; reason?: string },
  ) {
    return request<CashShiftMovement>(`/cash-shifts/${id}/movements`, {
      method: "POST",
      accessToken,
      body: JSON.stringify(input),
    });
  },
  cashShiftZReport(accessToken: string, id: string) {
    return request<CashShiftZReport>(`/cash-shifts/${id}/z-report`, { accessToken, cacheRead: false });
  },
  fxRates(accessToken: string) {
    return request<CurrencyRate[]>("/fx-rates", { accessToken, cacheRead: false });
  },
  upsertFxRate(accessToken: string, input: { baseCurrency: string; quoteCurrency: string; rate: number }) {
    return request<CurrencyRate>("/fx-rates", {
      method: "PUT",
      accessToken,
      body: JSON.stringify(input),
    });
  },
  consolidatedPnl(accessToken: string, baseCurrency = "USD") {
    return request<ConsolidatedPnlResponse>(
      `/statistics/consolidated-pnl?baseCurrency=${encodeURIComponent(baseCurrency)}`,
      { accessToken, cacheRead: false },
    );
  },
};
