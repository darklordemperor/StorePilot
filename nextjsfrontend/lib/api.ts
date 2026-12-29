import { ensureSuccess } from "./api-error";
import { parseAuthUser, parseRegistration, parseSession } from "./auth-response";
import type { AuthResponse, LoginInput, RegisterInput } from "./auth";
import { notifyResourceMutation, readResource } from "./resource-cache";

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3001/api";
export const API_BASE_URL = API_URL;

export function resolveProductImageUrl(imageUrl?: string | null): string | null {
  if (!imageUrl) return null;
  if (imageUrl.startsWith("/api/")) {
    return `${API_BASE_URL.replace(/\/api\/?$/, "")}${imageUrl}`;
  }
  return imageUrl;
}

type ApiOptions = RequestInit & {
  accessToken?: string;
  cacheRead?: boolean;
};

export { ApiError } from "./api-error";

export type PaginationQuery = {
  limit?: number;
  offset?: number;
  page?: number;
  cursor?: string;
  search?: string;
  storeId?: string;
  branchId?: string;
};

export type ProductQuery = PaginationQuery & { view?: "current" | "archived"; categoryId?: string; usableAs?: "parent" | "component" };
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

type AnyQuery = CustomerDirectoryQuery & ActivityQuery & {
  status?: string;
  view?: string;
  categoryId?: string;
  usableAs?: string;
  productId?: string;
  needsReview?: boolean;
};

function toQueryString(query?: AnyQuery): string {
  if (!query) return "";
  const params = new URLSearchParams();
  if (query.limit !== undefined) params.set("limit", String(query.limit));
  if (query.offset !== undefined) params.set("offset", String(query.offset));
  if (query.page !== undefined) params.set("page", String(query.page));
  if (query.cursor) params.set("cursor", query.cursor);
  if (query.search?.trim()) params.set("search", query.search.trim());
  if (query.storeId) params.set("storeId", query.storeId);
  if (query.branchId) params.set("branchId", query.branchId);
  if (query.status) params.set("status", query.status);
  if (query.view) params.set("view", query.view);
  if (query.categoryId) params.set("categoryId", query.categoryId);
  if (query.usableAs) params.set("usableAs", query.usableAs);
  if (query.productId) params.set("productId", query.productId);
  if (query.segmentId) params.set("segmentId", query.segmentId);
  if (query.category) params.set("category", query.category);
  if (query.startDate) params.set("startDate", query.startDate);
  if (query.endDate) params.set("endDate", query.endDate);
  if (query.needsReview) params.set("needsReview", "true");
  const str = params.toString();
  return str ? `?${str}` : "";
}

function request<T>(path: string, { accessToken, cacheRead = true, ...options }: ApiOptions = {}): Promise<T> {
  const load = () => fetchResource<T>(path, options, accessToken);
  return accessToken && cacheRead && !options.signal && (!options.method || options.method === "GET") ? readResource(accessToken, path, load) : load();
}

async function fetchResource<T>(path: string, options: RequestInit, accessToken?: string): Promise<T> {
  const headers = new Headers(options.headers);
  headers.set("Content-Type", "application/json");

  if (accessToken) {
    headers.set("Authorization", `Bearer ${accessToken}`);
  }

  // Propagate only random IDs. The server controls sampling.
  if (typeof window !== "undefined" && !headers.has("traceparent")) {
    const hex = Array.from(crypto.getRandomValues(new Uint8Array(24)), b => b.toString(16).padStart(2, "0")).join("");
    headers.set("traceparent", "00-" + hex.slice(0, 32) + "-" + hex.slice(32) + "-00");
  }
  const started = performance.now();
  const response = await fetch(`${API_URL}${path}`, {
    ...options,
    headers,
  }).finally(() => {
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("storepilot:fetch", { detail: performance.now() - started }));
    }
  });

  await ensureSuccess(response);
  const payload: unknown = await response.json().catch(() => null);

  if (accessToken && options.method && options.method !== "GET") {
    notifyResourceMutation(path);
  }
  return payload as T;
}

type Evidence = { expected: string | null; actual: string | null; version: number };
export type FinanceFinding = Evidence & {
  id: string; code: string; subject: string; branchId: string;
  lastSeen: string; reviewedAt: string | null; clearedAt: string | null;
};
type FinanceReview = Evidence & { id: string; note: string; actorId: string; createdAt: string };
type FinanceList = {
  scan: { lastSuccess: string; driftCount: number; truncated: boolean } | null;
  items: FinanceFinding[]; hasNext: boolean;
};

export const api = {
  finance(accessToken: string, storeId: string, branchId: string, startDate: string, endDate: string, page: number) {
    const params = new URLSearchParams({storeId,page:String(page),limit:"12"});
    if (branchId) params.set("branchId",branchId);
    if (startDate) params.set("startDate",startDate);
    if (endDate) params.set("endDate",endDate);
    return request<FinanceList>(`/finance?${params}`, {accessToken,cacheRead:false});
  },
  financeDetail(accessToken:string, storeId:string, id:string, page:number) {
    return request<FinanceFinding & {reviews:FinanceReview[];hasNext:boolean}>(`/finance/${id}${toQueryString({storeId,page,limit:10})}`,{accessToken,cacheRead:false});
  },
  reviewFinance(accessToken:string,storeId:string,id:string,version:number,note:string) {
    return request<FinanceReview>(`/finance/${id}/reviews${toQueryString({storeId})}`,{accessToken,method:"POST",body:JSON.stringify({version,note})});
  },
  activity(accessToken: string, query: ActivityQuery) {
    return request<{ events: ActivityEvent[]; hasMore: boolean }>(
      `/activity${toQueryString(query)}`,
      { accessToken, cacheRead: false, cache: "no-store" },
    );
  },
  apiErrors(
    accessToken: string,
    query?: { errorId?: string; statusCode?: number; limit?: number },
  ) {
    const params = new URLSearchParams();
    if (query?.errorId?.trim()) params.set("errorId", query.errorId.trim());
    if (query?.statusCode !== undefined) params.set("statusCode", String(query.statusCode));
    if (query?.limit !== undefined) params.set("limit", String(query.limit));
    const qs = params.toString();
    return request<{ entries: ApiErrorLogEntry[] }>(
      `/activity/errors${qs ? `?${qs}` : ""}`,
      { accessToken, cacheRead: false, cache: "no-store" },
    );
  },
  register(input: RegisterInput) {
    return request<unknown>("/auth/register", {
      method: "POST",
      credentials: "include",
      body: JSON.stringify(input),
    }).then(parseRegistration);
  },
  login(input: LoginInput) {
    return request<unknown>("/auth/login", {
      method: "POST",
      credentials: "include",
      body: JSON.stringify(input),
    }).then(parseSession);
  },
  /** The refresh token is in a cookie that scripts cannot read. */
  refresh() {
    return request<unknown>("/auth/refresh", {
      method: "POST",
      credentials: "include",
      body: "{}",
    }).then(parseSession);
  },
  logout() {
    return request<{ success: boolean }>("/auth/logout", {
      method: "POST",
      credentials: "include",
      body: "{}",
    });
  },
  logoutAll(accessToken: string) {
    return request<{ success: boolean }>("/auth/logout-all", {
      method: "POST",
      accessToken,
      credentials: "include",
    });
  },
  confirmEmail(token: string) {
    return request<{ success: true }>("/auth/confirm-email", {
      method: "POST",
      body: JSON.stringify({ token }),
    });
  },
  resendConfirmation(email: string) {
    return request<{ success: true }>("/auth/resend-confirmation", {
      method: "POST",
      body: JSON.stringify({ email }),
    });
  },
  forgotPassword(email: string) {
    return request<{ success: true }>("/auth/forgot-password", {
      method: "POST",
      body: JSON.stringify({ email }),
    });
  },
  resetPassword(input: { token: string; newPassword: string }) {
    return request<{ success: true }>("/auth/reset-password", {
      method: "POST",
      body: JSON.stringify(input),
    });
  },
  changePassword(
    accessToken: string,
    input: { currentPassword: string; newPassword: string },
  ) {
    return request<unknown>("/auth/password", {
      method: "PATCH",
      accessToken,
      credentials: "include",
      body: JSON.stringify(input),
    }).then(parseSession);
  },
  me(accessToken: string) {
    return request<unknown>("/auth/me", { accessToken, cacheRead: false }).then(parseAuthUser);
  },
  updateProfile(
    accessToken: string,
    input: { name?: string; avatarUrl?: string | null },
  ) {
    return request<unknown>("/auth/profile", {
      method: "PATCH",
      accessToken,
      body: JSON.stringify(input),
    }).then(parseAuthUser);
  },
  uploadAvatar(accessToken: string, dataUrl: string) {
    return request<unknown>("/auth/avatar", {
      method: "POST",
      accessToken,
      body: JSON.stringify({ dataUrl }),
    }).then(parseAuthUser);
  },
  /** One page, or every match without a limit. */
  products(accessToken: string, query?: ProductQuery, signal?: AbortSignal) {
    return request<Product[]>(`/products${toQueryString(query)}`, { accessToken, signal });
  },
  categories(accessToken: string) {
    return request<Category[]>("/categories", { accessToken });
  },
  createCategory(accessToken: string, input: { name: string; description?: string; storeId: string }) {
    return request<Category>("/categories", {
      method: "POST",
      accessToken,
      body: JSON.stringify(input),
    });
  },
  updateCategory(accessToken: string, id: string, input: { name: string }) {
    return request<Category>(`/categories/${id}`, { method: "PATCH", accessToken, body: JSON.stringify(input) });
  },
  deleteCategory(accessToken: string, id: string) {
    return request<Category>(`/categories/${id}`, { method: "DELETE", accessToken });
  },
  importProducts(accessToken: string, input: ImportProductsInput) {
    return request<ImportProductsResult>("/products/import", {
      method: "POST",
      accessToken,
      body: JSON.stringify(input),
    });
  },
  stores(accessToken: string) {
    return request<Store[]>("/stores", { accessToken });
  },
  updateStore(
    accessToken: string,
    id: string,
    input: Partial<Pick<Store, "name" | "code" | "description" | "currency" | "timezone">> & {
      pointsEarnAmount?: number;
      pointValue?: number;
      taxRate?: number;
      taxInclusive?: boolean;
    },
  ) {
    return request<Store>(`/stores/${id}`, {
      method: "PATCH",
      accessToken,
      body: JSON.stringify(input),
    });
  },
  branches(accessToken: string) {
    return request<Branch[]>("/branches", { accessToken });
  },
  inventory(accessToken: string, query?: PaginationQuery) {
    return request<InventoryStock[]>(`/inventory-stock${toQueryString(query)}`, { accessToken });
  },
  /** One page, or every row without a limit. */
  stockLevels(accessToken: string, query?: StockLevelQuery) {
    return request<{ items: StockLevel[]; hasMore: boolean }>(`/inventory-stock/levels${toQueryString(query)}`, { accessToken });
  },
  stockSummary(accessToken: string, query?: { storeId?: string }) {
    return request<StockSummary>(`/inventory-stock/summary${toQueryString(query)}`, { accessToken });
  },
  saveInventoryReorderRule(accessToken: string, input: InventoryReorderRuleInput) {
    return request<InventoryReorderRuleInput>("/inventory-stock/reorder-rules", { method: "PUT", accessToken, body: JSON.stringify(input) });
  },
  stockMovements(accessToken: string, query?: PaginationQuery) {
    return request<StockMovement[]>(`/stock-movements${toQueryString(query)}`, { accessToken });
  },
  customers(accessToken: string, query?: PaginationQuery, signal?: AbortSignal) {
    return request<Customer[]>(`/customers${toQueryString(query)}`, { accessToken, signal });
  },
  customerDirectory(accessToken: string, query?: CustomerDirectoryQuery) {
    return request<CustomerDirectory>(`/customers/directory${toQueryString(query)}`, { accessToken });
  },
  customerPurchases(accessToken: string, id: string, query?: PaginationQuery) {
    return request<CustomerPurchaseHistory>(`/customers/${id}/purchases${toQueryString(query)}`, { accessToken, cacheRead: false });
  },
  customerSegments(accessToken: string, query?: PaginationQuery) {
    return request<CustomerSegment[]>(`/customers/segments${toQueryString(query)}`, { accessToken });
  },
  saveCustomerSegment(accessToken: string, input: CustomerSegmentInput, id?: string) {
    return request<CustomerSegment>(id ? `/customers/segments/${id}` : "/customers/segments", { accessToken, method: id ? "PUT" : "POST", body: JSON.stringify(input) });
  },
  deleteCustomerSegment(accessToken: string, id: string) {
    return request<CustomerSegment>(`/customers/segments/${id}`, { accessToken, method: "DELETE" });
  },
  salesOrders(accessToken: string, query?: SalesOrderQuery, signal?: AbortSignal) {
    return request<SalesOrder[]>(`/sales-orders${toQueryString(query)}`, { accessToken, signal });
  },
  salesOrder(accessToken: string, id: string) {
    return request<SalesOrderDetail>(`/sales-orders/${id}`, { accessToken, cacheRead: false });
  },
  salesOrderSummary(accessToken: string) {
    return request<SalesOrderSummary>("/sales-orders/summary", { accessToken });
  },
  salesOrderReport(accessToken: string, query: SalesOrderReportQuery) {
    const params = new URLSearchParams(toQueryString(query));
    params.set("startDate", query.startDate);
    params.set("endDate", query.endDate);
    return request<SalesOrderReportRow[]>(`/sales-orders/report?${params}`, { accessToken, cacheRead: false });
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
  stockTransfers(accessToken: string, query?: PaginationQuery) {
    return request<StockTransfer[]>(`/stock-transfers${toQueryString(query)}`, { accessToken });
  },
  stockTransfer(accessToken: string, id: string) {
    return request<StockTransfer>(`/stock-transfers/${id}`, { accessToken });
  },
  createStockTransfer(accessToken: string, input: StockTransferInput) {
    return request<StockTransfer>("/stock-transfers", { method: "POST", accessToken, body: JSON.stringify(input) });
  },
  transitionStockTransfer(accessToken: string, id: string, action: "approve" | "receive" | "cancel") {
    return request<StockTransfer>(`/stock-transfers/${id}/${action}`, { method: "PATCH", accessToken });
  },
  suppliers(accessToken: string, query?: PaginationQuery) {
    return request<Supplier[]>(`/suppliers${toQueryString(query)}`, { accessToken });
  },
  saveSupplier(accessToken: string, input: SupplierInput, id?: string) {
    const body = id ? {
      name: input.name, email: input.email, phone: input.phone, leadTimeDays: input.leadTimeDays,
      minimumOrderUnits: input.minimumOrderUnits, packSize: input.packSize,
    } : input;
    return request<Supplier>(id ? `/suppliers/${id}` : "/suppliers", { method: id ? "PATCH" : "POST", accessToken, body: JSON.stringify(body) });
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
    return request<PurchaseOrderDetail>("/purchase-orders", { method: "POST", accessToken, body: JSON.stringify(input) });
  },
  receivePurchaseOrder(accessToken: string, id: string, receiptId: string, items: PurchaseQuantity[]) {
    return request<PurchaseOrderDetail>(`/purchase-orders/${id}/receipts`, { method: "POST", accessToken, body: JSON.stringify({ receiptId, items }) });
  },
  cancelPurchaseOrder(accessToken: string, id: string, reason?: string) {
    return request<PurchaseOrderDetail>(`/purchase-orders/${id}/cancel`, { method: "PATCH", accessToken, body: JSON.stringify({ reason: reason || undefined }) });
  },
  stockCounts(accessToken: string, query?: StockCountQuery) {
    return request<StockCount[]>(`/stock-counts${toQueryString(query)}`, { accessToken });
  },
  stockCount(accessToken: string, id: string) {
    return request<StockCountDetail>(`/stock-counts/${id}`, { accessToken, cacheRead: false });
  },
  openStockCount(accessToken: string, branchId: string, productIds: string[]) {
    return request<StockCountDetail>("/stock-counts", { method: "POST", accessToken, body: JSON.stringify({ branchId, productIds }) });
  },
  submitStockCount(accessToken: string, id: string, items: { productId: string; counted: number }[]) {
    return request<StockCountDetail>(`/stock-counts/${id}/submit`, { method: "PATCH", accessToken, body: JSON.stringify({ items }) });
  },
  reviewStockCount(accessToken: string, id: string, decision: StockCountDecision, reason: string) {
    return request<StockCountDetail>(`/stock-counts/${id}/review`, { method: "PATCH", accessToken, body: JSON.stringify({ decision, reason }) });
  },
  operationalAlerts(accessToken: string, storeId?: string) {
    const query = storeId ? `?storeId=${encodeURIComponent(storeId)}` : "";
    return request<OperationalAlerts>(`/statistics/alerts${query}`, { accessToken });
  },
  executiveSummary(accessToken: string, storeId?: string) {
    const query = storeId ? `?storeId=${encodeURIComponent(storeId)}` : "";
    return request<ExecutiveSummary>(`/statistics/executive-summary${query}`, { accessToken });
  },
  refundDay(accessToken: string, storeId: string, date: string, page: number) {
    const params = new URLSearchParams({ storeId, date, page: String(page), limit: "20" });
    return request<{ hasMore: boolean; items: { id: string; orderNumber: string; full: boolean; amount: string }[] }>(
      `/statistics/refund-day?${params}`, { accessToken, cacheRead: false },
    );
  },
  saveCrm(accessToken: string, query: string) {
    return request<{ count: number }>("/crm/snapshots?" + query, { accessToken, method: "POST" });
  },
  benefits(accessToken: string, storeId: string, customerId: string) {
    return request<Benefits>("/crm/benefits?" + new URLSearchParams({storeId,customerId}),{accessToken,cacheRead:false});
  },
  membership(accessToken:string, input:{storeId:string;customerId:string}&({enabled:boolean}|{expected:number})) {
    return request<unknown>("/crm/"+("enabled" in input?"consent":"expire"),{accessToken,method:"POST",body:JSON.stringify(input)});
  },
  planCampaign(accessToken:string, terms:Offer, quote?:string) {
    return request<OfferPreview>("/crm/"+(quote?"campaigns":"preview"),{accessToken,method:"POST",body:JSON.stringify({...terms,quote})});
  },
  campaigns(accessToken:string,storeId:string,page:number){
    return request<{items:CampaignResult[];hasNext:boolean}>("/crm/campaigns?"+new URLSearchParams({storeId,page:String(page),limit:"5"}),{accessToken,cacheRead:false});
  },
  crmReport(accessToken: string, query: string) {
    return request<CrmReport>("/crm/report?" + query, { accessToken, cacheRead: false });
  },
  crmProfile(accessToken: string, storeId: string, customerId: string, days: number) {
    const query = new URLSearchParams({ storeId, customerId, days: String(days) });
    return request<CrmProfile>("/crm/profile?" + query, { accessToken, cacheRead: false });
  },
  supplyPlan(accessToken: string, params: string) {
    return request<SupplyPlan>(`/supply/plan?${params}`, { accessToken, cacheRead: false });
  },
  confirmSupply(accessToken: string, params: string, quote: string, requestId: string) {
    return request<{ orderIds: string[]; transferId: string | null; total: string }>(`/supply/confirm?${params}`, {
      accessToken, method: "POST", body: JSON.stringify({ requestId, quote, confirmed: true }),
    });
  },
  forecast(accessToken: string, input: ForecastQuery) {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(input)) {
      if (value !== undefined) params.set(key, String(value));
    }
    return request<ForecastReport>(`/statistics/forecast?${params}`, { accessToken, cacheRead: false });
  },
  salesTrends(accessToken: string, input: Required<BranchPerformanceQuery>) {
    const params = new URLSearchParams(input);
    return request<SalesTrends>(`/statistics/sales-trends?${params}`, { accessToken });
  },
  branchPerformance(accessToken: string, input: BranchPerformanceQuery) {
    const params = new URLSearchParams({ startDate: input.startDate, endDate: input.endDate });
    if (input.storeId) params.set("storeId", input.storeId);
    return request<BranchPerformanceResponse>(`/statistics/branch-performance?${params.toString()}`, { accessToken, cacheRead: false });
  },
  taxReport(accessToken: string, { year, storeId }: { year: number; storeId?: string }) {
    const params = new URLSearchParams({ year: String(year) });
    if (storeId) params.set("storeId", storeId);
    return request<TaxReport>(`/statistics/tax-report?${params}`, { accessToken });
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
  statistics(accessToken: string, input: StatisticsQuery) {
    const params = new URLSearchParams();
    params.set("period", input.period);
    if (input.month) params.set("month", String(input.month));
    if (input.year) params.set("year", String(input.year));

    return request<StatisticsResponse>(`/statistics?${params.toString()}`, {
      accessToken,
    });
  },
  users(accessToken: string, query?: PaginationQuery) {
    return request<AuthResponse["user"][]>(`/users${toQueryString(query)}`, { accessToken });
  },
  createUser(
    accessToken: string,
    input: {
      email: string;
      password: string;
      name?: string;
      role?: AuthResponse["user"]["role"];
      storeId?: string;
      branchId?: string;
    },
  ) {
    return request<AuthResponse["user"]>("/users", {
      method: "POST",
      accessToken,
      body: JSON.stringify(input),
    });
  },
  updateUser(
    accessToken: string,
    id: string,
    input: Partial<AuthResponse["user"]> & { password?: string },
  ) {
    return request<AuthResponse["user"]>(`/users/${id}`, {
      method: "PATCH",
      accessToken,
      body: JSON.stringify(input),
    });
  },
  deleteUser(accessToken: string, id: string) {
    return request<AuthResponse["user"]>(`/users/${id}`, {
      method: "DELETE",
      accessToken,
    });
  },
  createProduct(accessToken: string, input: CreateProductInput) {
    return request<Product>("/products", {
      method: "POST",
      accessToken,
      body: JSON.stringify(input),
    });
  },
  updateProduct(accessToken: string, id: string, input: UpdateProductInput) {
    return request<Product>(`/products/${id}`, {
      method: "PATCH",
      accessToken,
      body: JSON.stringify(input),
    });
  },
  uploadProductImage(accessToken: string, id: string, dataUrl: string) {
    return request<Product>(`/products/${id}/image`, {
      method: "POST",
      accessToken,
      body: JSON.stringify({ dataUrl }),
    });
  },
  bulkUpdateProductPrice(
    accessToken: string,
    input: {
      storeId: string;
      categoryId?: string;
      mode: "PERCENTAGE" | "FIXED";
      delta: number;
      reason: string;
    },
  ) {
    return request<{ updatedCount: number; skippedCount: number }>("/products/bulk-price", {
      method: "POST",
      accessToken,
      body: JSON.stringify(input),
    });
  },
  archiveProduct(accessToken: string, id: string) {
    return request<Product>(`/products/${id}`, {
      method: "DELETE",
      accessToken,
    });
  },
  restoreProduct(accessToken: string, id: string) {
    return request<Product>(`/products/${id}/restore`, { method: "PATCH", accessToken });
  },
  createBranch(accessToken: string, input: CreateBranchInput) {
    return request<Branch>("/branches", {
      method: "POST",
      accessToken,
      body: JSON.stringify(input),
    });
  },
  updateBranch(accessToken: string, id: string, input: UpdateBranchInput) {
    return request<Branch>(`/branches/${id}`, { method: "PATCH", accessToken, body: JSON.stringify(input) });
  },
  restoreBranch(accessToken: string, id: string) {
    return request<Branch>(`/branches/${id}/restore`, { method: "PATCH", accessToken });
  },
  archiveBranch(accessToken: string, id: string) {
    return request<Branch>(`/branches/${id}`, {
      method: "DELETE",
      accessToken,
    });
  },
  stockLosses(accessToken: string, { storeId, startDate, endDate }: { storeId?: string; startDate: string; endDate: string }) {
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
  createCustomer(accessToken: string, input: CreateCustomerInput) {
    return request<Customer>("/customers", {
      method: "POST",
      accessToken,
      body: JSON.stringify(input),
    });
  },
  updateCustomer(accessToken: string, id: string, input: UpdateCustomerInput) {
    return request<Customer>(`/customers/${id}`, { method: "PATCH", accessToken, body: JSON.stringify(input) });
  },
  deleteCustomer(accessToken: string, id: string) {
    return request<Customer>(`/customers/${id}`, {
      method: "DELETE",
      accessToken,
    });
  },
  createSalesOrder(accessToken: string, input: CreateSalesOrderInput) {
    return request<SalesOrder>("/sales-orders", {
      method: "POST",
      accessToken,
      body: JSON.stringify(input),
    });
  },
  updateSalesOrder(accessToken: string, id: string, input: Partial<SalesOrder> & { giftCardCode?: string }) {
    return request<SalesOrder>(`/sales-orders/${id}`, {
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
  cashShifts(accessToken: string, query?: PaginationQuery & { status?: "OPEN" | "CLOSED"; needsReview?: boolean }) {
    return request<CashShift[]>(`/cash-shifts${toQueryString(query)}`, { accessToken });
  },
  expenses(
    accessToken: string,
    query?: PaginationQuery & { category?: ExpenseCategory; startDate?: string; endDate?: string },
  ) {
    const params = new URLSearchParams(
      toQueryString(query ? { ...query, category: undefined, startDate: undefined, endDate: undefined } : undefined).replace(/^\?/, ""),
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
    }>(
      `/gift-cards/lookup?storeId=${encodeURIComponent(storeId)}&code=${encodeURIComponent(code)}`,
      { accessToken, cacheRead: false },
    );
  },
  createGiftCard(accessToken: string, input: CreateGiftCardInput) {
    return request<GiftCard>("/gift-cards", { method: "POST", accessToken, body: JSON.stringify(input) });
  },
  redeemGiftCard(accessToken: string, input: { storeId: string; code: string; amount: number; salesOrderId?: string; note?: string }) {
    return request<GiftCard>("/gift-cards/redeem", { method: "POST", accessToken, body: JSON.stringify(input) });
  },
  adjustGiftCard(accessToken: string, id: string, input: { amount: number; note?: string }) {
    return request<GiftCard>(`/gift-cards/${id}/adjust`, { method: "POST", accessToken, body: JSON.stringify(input) });
  },
  topUpGiftCard(accessToken: string, id: string, input: { amount: number; note?: string }) {
    return request<GiftCard>(`/gift-cards/${id}/top-up`, { method: "POST", accessToken, body: JSON.stringify(input) });
  },
  setGiftCardStatus(accessToken: string, id: string, isActive: boolean) {
    return request<GiftCard>(`/gift-cards/${id}/status`, { method: "PATCH", accessToken, body: JSON.stringify({ isActive }) });
  },
  webhooks(accessToken: string, query?: PaginationQuery) {
    return request<WebhookEndpoint[]>(`/webhooks${toQueryString(query)}`, { accessToken });
  },
  createWebhook(accessToken: string, input: { storeId: string; url: string; events: string[]; secret?: string }) {
    return request<WebhookEndpoint & { secret: string }>("/webhooks", { method: "POST", accessToken, body: JSON.stringify(input) });
  },
  updateWebhook(accessToken: string, id: string, input: { url?: string; events?: string[]; isActive?: boolean }) {
    return request<WebhookEndpoint>(`/webhooks/${id}`, { method: "PATCH", accessToken, body: JSON.stringify(input) });
  },
  deleteWebhook(accessToken: string, id: string) {
    return request<{ id: string }>(`/webhooks/${id}`, { method: "DELETE", accessToken });
  },
  webhookDeliveries(accessToken: string, id: string) {
    return request<WebhookDelivery[]>(`/webhooks/${id}/deliveries`, { accessToken, cacheRead: false });
  },
  retryWebhookDelivery(accessToken: string, deliveryId: string) {
    return request<WebhookDelivery>(`/webhooks/deliveries/${deliveryId}/retry`, { method: "POST", accessToken });
  },
  rotateWebhookSecret(accessToken: string, id: string) {
    return request<RotatedWebhookSecret>(`/webhooks/${id}/rotate-secret`, {
      method: "POST",
      accessToken,
    });
  },
  apiKeys(accessToken: string, query?: PaginationQuery) {
    return request<ApiKeyRecord[]>(`/api-keys${toQueryString(query)}`, { accessToken });
  },
  createApiKey(accessToken: string, input: CreateApiKeyInput) {
    return request<CreatedApiKey>("/api-keys", {
      method: "POST",
      accessToken,
      body: JSON.stringify(input),
    });
  },
  rotateApiKey(accessToken: string, id: string, input?: { expiresInDays?: number }) {
    return request<RotatedApiKey>(`/api-keys/${id}/rotate`, {
      method: "POST",
      accessToken,
      body: JSON.stringify(input ?? {}),
    });
  },
  revokeApiKey(accessToken: string, id: string) {
    return request<ApiKeyRecord>(`/api-keys/${id}`, {
      method: "DELETE",
      accessToken,
    });
  },
  systemHealth(accessToken: string) {
    return request<SystemHealthStatus>("/health/system", { accessToken, cacheRead: false });
  },
  retryDlqJob(accessToken: string, id: string) {
    return request<{ retried: boolean; id: string }>(`/health/dlq/${encodeURIComponent(id)}/retry`, {
      method: "POST",
      accessToken,
    });
  },
  clearDlq(accessToken: string) {
    return request<{ cleared: number }>("/health/dlq", { method: "DELETE", accessToken });
  },
  clearBackendCache(accessToken: string) {
    return request<{ cleared: boolean }>("/health/cache/clear", { method: "POST", accessToken });
  },
  setupTotp(accessToken: string) {
    return request<TotpSetupResponse>("/auth/2fa/setup", { method: "POST", accessToken });
  },
  enableTotp(accessToken: string, code: string) {
    return request<{ totpEnabled: boolean; recoveryCodes: string[] }>("/auth/2fa/enable", {
      method: "POST",
      accessToken,
      body: JSON.stringify({ code }),
    });
  },
  countRecoveryCodes(accessToken: string) {
    return request<{ remaining: number }>("/auth/2fa/recovery-codes", { accessToken, cacheRead: false });
  },
  replaceRecoveryCodes(accessToken: string, code: string) {
    return request<{ recoveryCodes: string[] }>("/auth/2fa/recovery-codes", {
      method: "POST",
      accessToken,
      body: JSON.stringify({ code }),
    });
  },
  disableTotp(accessToken: string, code: string) {
    return request<{ totpEnabled: boolean }>("/auth/2fa/disable", {
      method: "POST",
      accessToken,
      body: JSON.stringify({ code }),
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
    return request<CashShift>(`/cash-shifts/${id}/review`, { method: "PATCH", accessToken, body: JSON.stringify({ note }) });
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
    return request<{ promoCodeId: string; code: string; type: "PERCENTAGE" | "FIXED"; value: string; discountAmount: string }>(
      "/promo-codes/validate",
      { method: "POST", accessToken, body: JSON.stringify(input) },
    );
  },
  deletePromoCode(accessToken: string, id: string) {
    return request<PromoCode>(`/promo-codes/${id}`, { method: "DELETE", accessToken });
  },
  /** Products an order can contain. `quantity` is the stock at the branch. */
  sellableProducts(
    accessToken: string,
    query: { storeId: string; branchId?: string; search?: string; limit?: number; ids?: string[] },
  ) {
    const params = new URLSearchParams({ storeId: query.storeId });
    if (query.branchId) params.set("branchId", query.branchId);
    if (query.search) params.set("search", query.search);
    if (query.limit) params.set("limit", String(query.limit));
    if (query.ids) params.set("ids", query.ids.join(","));
    return request<{ items: SellableProduct[]; hasMore: boolean }>(`/products/sellable?${params}`, { accessToken, cacheRead: false });
  },
  async sellableProductsById(accessToken: string, { ids, ...scope }: { storeId: string; branchId?: string; ids: string[] }) {
    const groups = Array.from({ length: Math.ceil(ids.length / 50) }, (_, index) => ids.slice(index * 50, index * 50 + 50));
    const pages = await Promise.all(groups.map((group) => api.sellableProducts(accessToken, { ...scope, ids: group })));
    return pages.flatMap((page) => page.items);
  },
  customerPoints(accessToken: string, id: string) {
    return request<CustomerPointsSummary>(`/customers/${id}/points`, { accessToken, cacheRead: false });
  },
  adjustCustomerPoints(accessToken: string, id: string, input: { points: number; note?: string }) {
    return request<CustomerPointEntry>(`/customers/${id}/points`, {
      method: "POST",
      accessToken,
      body: JSON.stringify(input),
    });
  },
  sessions(accessToken: string) {
    return request<AuthSession[]>("/auth/sessions", { accessToken, cacheRead: false });
  },
  revokeSession(accessToken: string, id: string) {
    return request<{ message: string }>(`/auth/sessions/${id}`, { method: "DELETE", accessToken });
  },
  importCustomers(accessToken: string, input: ImportCustomersInput) {
    return request<ImportCustomersResult>("/customers/import", {
      method: "POST",
      accessToken,
      body: JSON.stringify(input),
    });
  },
  dailyDigest(accessToken: string, storeId?: string) {
    return request<DailyDigestResponse>(`/notifications/daily-digest${storeId ? `?storeId=${encodeURIComponent(storeId)}` : ""}`, {
      accessToken,
      cacheRead: false,
    });
  },
  sendDailyDigest(accessToken: string, storeId?: string) {
    return request<SendDailyDigestResponse>(
      `/notifications/daily-digest/send${storeId ? `?storeId=${encodeURIComponent(storeId)}` : ""}`,
      {
        method: "POST",
        accessToken,
      },
    );
  },
  dailyDigestConfig(accessToken: string, storeId?: string) {
    return request<DailyDigestConfig>(
      `/notifications/daily-digest/config${storeId ? `?storeId=${encodeURIComponent(storeId)}` : ""}`,
      { accessToken, cacheRead: false },
    );
  },
  updateDailyDigestConfig(
    accessToken: string,
    input: { storeId: string; enabled: boolean; intervalHours: number },
  ) {
    return request<DailyDigestConfig>("/notifications/daily-digest/config", {
      method: "PATCH",
      accessToken,
      body: JSON.stringify(input),
    });
  },
  dailyDigestLogs(accessToken: string, storeId?: string) {
    return request<DailyDigestLog[]>(
      `/notifications/daily-digest/logs${storeId ? `?storeId=${encodeURIComponent(storeId)}` : ""}`,
      { accessToken, cacheRead: false },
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
  staffPerformance(
    accessToken: string,
    query?: { storeId?: string; commissionRate?: number; startDate?: string; endDate?: string },
  ) {
    const params = new URLSearchParams();
    if (query?.storeId) params.set("storeId", query.storeId);
    if (query?.commissionRate !== undefined) params.set("commissionRate", String(query.commissionRate));
    if (query?.startDate) params.set("startDate", query.startDate);
    if (query?.endDate) params.set("endDate", query.endDate);
    const qs = params.toString();
    return request<StaffPerformanceResponse>(`/statistics/staff-performance${qs ? `?${qs}` : ""}`, {
      accessToken,
      cacheRead: false,
    });
  },
  productPriceHistory(accessToken: string, productId: string) {
    return request<ProductPriceHistoryEntry[]>(`/products/${productId}/price-history`, {
      accessToken,
      cacheRead: false,
    });
  },
  publicReceipt(token: string) {
    return request<PublicReceiptResponse>(`/public/receipts/${encodeURIComponent(token)}`, {
      cacheRead: false,
    });
  },
};

export type Store = {
  id: string;
  name: string;
  code: string | null;
  description?: string | null;
  currency?: string;
  timezone?: string;
  /** Money spent for each point earned. Zero turns earning off. */
  pointsEarnAmount?: string;
  /** Money that one point takes off an order. */
  pointValue?: string;
  /** Tax percentage that new orders start with. */
  taxRate?: string;
  /** Product prices already contain the tax. */
  taxInclusive?: boolean;
  branches?: Branch[];
  createdAt: string;
};

export type Branch = {
  id: string;
  name: string;
  code: string | null;
  address: string | null;
  archivedAt: string | null;
  storeId: string;
  store?: Store;
  createdAt: string;
};

export type Category = {
  id: string;
  name: string;
  description?: string | null;
  storeId?: string;
};

export type Product = {
  id: string;
  name: string;
  sku: string;
  barcode?: string | null;
  imageUrl?: string | null;
  preferredSupplierId?: string | null;
  description: string | null;
  price: string | number;
  cost: string | number;
  isActive: boolean;
  archivedAt: string | null;
  parentProductId?: string | null;
  variantAttributes?: Record<string, string> | null;
  isBundle?: boolean;
  storeId: string;
  categoryId: string | null;
  store?: Pick<Store, "id" | "name" | "code">;
  category?: Pick<Category, "id" | "name"> | null;
  /** The total of all branches, in lists. */
  stock?: number;
  createdAt: string;
};

export type ImportProductRowInput = {
  sku: string;
  name: string;
  price: number;
  cost?: number;
  categoryName?: string;
  openingStock?: number;
};

export type ImportProductsInput = {
  storeId: string;
  branchId?: string;
  dryRun?: boolean;
  rows: ImportProductRowInput[];
};

export type ImportProductsResult = {
  dryRun: boolean;
  totalRows: number;
  validCount: number;
  errorCount: number;
  createdCount: number;
  errors: Array<{ row: number; sku: string; reason: string }>;
};

export type InventoryStock = {
  id: string;
  quantity: number;
  productId: string;
  branchId: string;
  product?: Product;
  branch?: Branch;
  updatedAt: string;
};

export type InventoryReorderRuleInput = { productId: string; branchId: string; minimum: number; target: number };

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

export type SupplierInput = { storeId: string; name: string; email: string | null; phone: string | null; leadTimeDays?: number; minimumOrderUnits?: number; packSize?: number };
export type SupplyPlan = {
  branchId: string; sourceBranchId?: string; start: string; until: string; timezone: string;
  total: string;
  quote: string;
  hasNext: boolean;
  orders: { supplierId: string; total: string }[];
  transfers: { productId: string; quantity: number }[];
  items: {
    productId: string; sku: string; quantity: number; abc: string | null; trigger: number;
    supplier: { id: string; name: string; minimumOrderUnits: number; packSize: number; samples: number; p95Days: number | null; otifPct: number | null } | null;
    flow?: { ordered: number; eta: string | null; inbound: number; outbound: number; late: number };
    kpi: { sold: number | null; observedDays: number; xyz: string | null; ledgerBalance: number; daysCover: number | null; dio: number | null; turnover: number | null; stockoutPct: number | null; carryingCost: string | null; overstock: number | null };
    policy: { mode: string; buffer: number; fixed: number; leadDays: number };
    transfer: { quantity: number; floor: number; fee: string };
    purchase: { quantity: number; eoq: number };
    comparison: { folds: number; dynamicShort: number; fixedShort: number } | null;
    atRisk: boolean; projectedArrival: string; unitCost: string; estimatedCost: string;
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

export type Customer = {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  address: string | null;
  storeId: string;
  store?: Pick<Store, "id" | "name" | "code">;
  createdAt: string;
};

export type CustomerDirectory = {
  items: (Pick<Customer, "id" | "name" | "email" | "phone" | "address" | "storeId"> & { storeName: string; purchases: number; netSpend: string })[];
  total: number;
  purchases: number;
  topCustomer: { name: string; netSpend: string } | null;
};

export type CustomerPurchaseHistory = {
  customer: Pick<Customer, "id" | "name"> & { store: Pick<Store, "name"> };
  total: number;
  purchases: number;
  netSpend: string;
  items: {
    id: string;
    orderNumber: string;
    status: "COMPLETED" | "REFUNDED";
    createdAt: string;
    totalAmount: string;
    refundedAmount: string;
    branch: Pick<Branch, "name">;
    items: { id: string; quantity: number; refundedQuantity: number; product: Pick<Product, "name" | "sku"> }[];
  }[];
};

export type CustomerSegmentInput = {
  storeId?: string;
  name: string;
  minimumPurchases: number;
  minimumNetSpend: number;
};

export type CustomerSegment = Omit<CustomerSegmentInput, "minimumNetSpend" | "storeId"> & {
  id: string;
  storeId: string;
  minimumNetSpend: string;
  store?: Pick<Store, "name">;
};

export type PaymentMethod = "CASH" | "CARD" | "QR" | "TRANSFER" | "GIFT_CARD";

export type SalesOrder = {
  id: string;
  orderNumber: string;
  receiptToken?: string | null;
  status: "DRAFT" | "COMPLETED" | "CANCELLED" | "REFUNDED";
  subtotal?: string | number;
  discountAmount?: string | number;
  taxAmount?: string | number;
  manualDiscount?: string | number;
  taxRate?: string | number;
  taxInclusive?: boolean;
  pointsRedeemed?: number;
  pointValue?: string;
  giftCardId?: string | null;
  totalAmount: string | number;
  refundedAmount: string | number;
  paymentMethod?: PaymentMethod;
  storeId: string;
  branchId: string;
  customerId: string | null;
  userId: string | null;
  customer?: Customer | null;
  branch?: Branch;
  user?: AuthResponse["user"] | null;
  items?: Array<{
    id: string;
    productId: string;
    quantity: number;
    refundedQuantity: number;
    unitPrice: string | number;
    lineTotal: string | number;
    product?: Product;
  }>;
  createdAt: string;
};

export type SalesOrderPayment = {
  id: string;
  method: PaymentMethod;
  amount: string;
  reference?: string | null;
};

export type SalesOrderDetail = SalesOrder & {
  store: Pick<Store, "name"> & Partial<Pick<Store, "timezone" | "currency">>;
  items: NonNullable<SalesOrder["items"]>;
  payments?: SalesOrderPayment[];
  promoCode?: { code: string; type: "PERCENTAGE" | "FIXED"; value: string; minOrderAmount: string } | null;
  stockMovements: StockMovement[];
  refunds: SalesRefund[];
  updatedAt: string;
};

export type SalesRefundQuantity = { salesOrderItemId: string; quantity: number };

export type SalesRefund = {
  id: string;
  amount: string;
  createdAt: string;
  user: AuthResponse["user"] | null;
  items: { id: string; salesOrderItemId: string | null; productId: string; quantity: number; amount: string }[];
};

export type SalesOrderSummary = { completedTotal: string; completedCount: number; draftCount: number };

export type SalesOrderReportQuery = Pick<SalesOrderQuery, "search" | "branchId" | "status" | "storeId"> & { startDate: string; endDate: string };

export type SalesOrderReportRow = {
  orderNumber: string;
  createdAt: string;
  status: SalesOrder["status"];
  branchName: string;
  customerName: string;
  subtotal: string;
  discountAmount: string;
  taxAmount: string;
  totalAmount: string;
  refundAmount: string;
};

export type StockTransferInput = { sourceBranchId: string; destinationBranchId: string; items: Array<{ productId: string; quantity: number }> };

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

export type UpdateDraftItemsInput = {
  updatedAt: string;
  items: Array<{ id?: string; productId: string; quantity: number }>;
};

export type CreateProductInput = {
  name: string;
  sku: string;
  barcode?: string;
  imageUrl?: string;
  preferredSupplierId?: string;
  price: number;
  cost?: number;
  storeId: string;
  categoryId?: string;
  isActive?: boolean;
  parentProductId?: string;
  variantAttributes?: Record<string, string>;
  isBundle?: boolean;
  bundleComponents?: Array<{ componentProductId: string; quantity: number }>;
};

export type UpdateProductInput = Partial<
  Pick<
    CreateProductInput,
    "name" | "sku" | "barcode" | "imageUrl" | "preferredSupplierId" | "categoryId" | "price" | "cost" | "parentProductId" | "variantAttributes" | "isBundle" | "bundleComponents"
  >
> & { priceChangeReason?: string };

export type CreateBranchInput = {
  name: string;
  code?: string;
  address?: string;
  storeId: string;
};

/** Null clears a field. */
export type UpdateBranchInput = { name: string; code: string | null; address: string | null };

export type CreateStockMovementInput = {
  type: "IN" | "OUT" | "ADJUSTMENT" | "SALE" | "RETURN";
  quantity: number;
  productId: string;
  branchId: string;
  note?: string;
  reason?: StockLossReason;
  supplierId?: string;
};

export type CreateCustomerInput = {
  name: string;
  email?: string;
  phone?: string;
  address?: string;
  storeId: string;
};

/** Null clears a field. */
export type UpdateCustomerInput = { name: string; email: string | null; phone: string | null; address: string | null };

export type SalesOrderPaymentInput = {
  method: PaymentMethod;
  amount: number;
  reference?: string;
};

export type CreateSalesOrderInput = {
  idempotencyKey?: string;
  orderNumber: string;
  status?: "DRAFT" | "COMPLETED";
  storeId: string;
  branchId: string;
  customerId?: string;
  discountAmount?: number;
  taxRate?: number;
  taxInclusive?: boolean;
  paymentMethod?: PaymentMethod;
  payments?: SalesOrderPaymentInput[];
  promoCode?: string;
  pointsToRedeem?: number;
  giftCardCode?: string;
  items: Array<{
    productId: string;
    quantity: number;
    unitPrice?: number;
  }>;
};

export type StatisticsPeriod = "week" | "month" | "year";

export type StatisticsQuery = {
  period: StatisticsPeriod;
  month?: number;
  year?: number;
};

export type BranchPerformanceQuery = { startDate: string; endDate: string; storeId?: string };
type SalesPoint = {
  orders: number; gross: string; refunds: string; net: string; fullRefunds: number;
  partialRefunds: number; netPerOrder: string | null; refundPct: string | null;
};
type ProductRank = { id: string; name: string; units: number; net: string; sharePct: string | null };
export type ForecastQuery = {
  storeId?: string;
  branchId: string;
  limit?: number;
  page?: number;
  offset?: number;
  leadDays?: number;
  safetyDays?: number;
  idleDays?: number;
};

type Horizons<T> = { days7: T; days30: T; days90: T };

type Margin = { net: string; cogs: string | null; expenses: string; profit: string | null; missingCost: boolean };

export type ForecastReport = {
  anomalies: { day: string; kind: "SPIKE" | "DROP"; actual: string; baseline: string; changePct: string; samples: number; noOrders: boolean }[];
  storeSegments: { segment: "CHAMPION" | "ACTIVE" | "AT_RISK" | "DORMANT"; customers: number; orders: number; retained: string; meanRecency: number }[];
  margins: {
    branch: Margin;
    unallocated: string;
    products: (Margin & { productId: string | null; sku: string | null })[];
    categories: (Margin & { id: string | null; name: string | null })[];
    hasNext: boolean;
  };
  storeId: string;
  branchId: string;
  timezone: string;
  start: string;
  until: string;
  leadDays: number;
  safetyDays: number;
  idleDays: number;
  model: "weekday-mean";
  weeks: number;
  audit: {
    ready: boolean;
    issues: string[];
    historyDays: number;
    activeDays: number;
    zeroFilledDays: number;
    recentDays: number;
    invalidOrders: number;
  };
  sales: Horizons<string> | null;
  hasNext: boolean;
  items: Array<{
    productId: string;
    sku: string;
    quantity: number;
    incoming: number;
    minimum: number;
    target: number;
    forecast: { observedDays: number; units: number; projected: Horizons<number> | null };
    age: { status: "DEAD" | "ACTIVE" | "EMPTY" | "NEW"; idleDays: number; lastSale: string | null; tiedCost: string };
    reorder: { position: number; coverage: number; trigger: number; target: number; suggested: number } | null;
  }>;
};

export type SalesTrends = {
  storeId: string; currency: string; timezone: string;
  current: SalesPoint & BranchPerformanceQuery; previous: SalesPoint & BranchPerformanceQuery;
  netChange: string; netChangePct: string | null; series: (SalesPoint & { date: string })[];
  bySales: ProductRank[]; byUnits: ProductRank[]; productNet: string; unallocatedNet: string;
  customers: { newBuyers: number; returningBuyers: number; guestOrders: number; guestNet: string; identifiedNet: string };
  branches: { id: string; name: string; current: string; previous: string; orders: number; previousOrders: number }[];
};

export type CashShiftMovement = {
  id: string;
  cashShiftId: string;
  type: "CASH_IN" | "CASH_OUT" | "SAFE_DROP";
  amount: string | number;
  reason: string | null;
  createdAt: string;
  user?: AuthResponse["user"] | null;
};

export type CashShift = {
  id: string;
  branchId: string;
  status: "OPEN" | "CLOSED";
  openingFloat: string | number;
  expectedCash: string | number | null;
  countedCash: string | number | null;
  variance: string | number | null;
  note: string | null;
  openedAt: string;
  closedAt: string | null;
  branch: Pick<Branch, "id" | "name" | "storeId">;
  openedBy: AuthResponse["user"] | null;
  closedBy: AuthResponse["user"] | null;
  reviewedAt: string | null;
  reviewNote: string | null;
  reviewedBy: AuthResponse["user"] | null;
  movements?: CashShiftMovement[];
};

export type CashShiftZReport = {
  shift: CashShift;
  orderCount: number;
  grossSales: string;
  totalDiscounts: string;
  totalTax: string;
  totalRefunds: string;
  netSales: string;
  paymentBreakdown: Record<PaymentMethod, string>;
};

export type PromoCode = {
  id: string;
  storeId: string;
  code: string;
  description: string | null;
  type: "PERCENTAGE" | "FIXED";
  value: string | number;
  minOrderAmount: string | number;
  maxUses: number | null;
  usedCount: number;
  isActive: boolean;
  startsAt: string | null;
  expiresAt: string | null;
};

export type CreatePromoCodeInput = {
  storeId: string;
  code: string;
  description?: string;
  type: "PERCENTAGE" | "FIXED";
  value: number;
  minOrderAmount?: number;
  maxUses?: number;
};

export type CustomerPointEntry = {
  id: string;
  customerId: string;
  salesOrderId: string | null;
  type: "EARN" | "REDEEM" | "REVERSAL" | "ADJUSTMENT";
  points: number;
  note: string | null;
  createdAt: string;
};

export type SellableProduct = {
  id: string;
  sku: string;
  barcode: string | null;
  name: string;
  price: string;
  storeId: string;
  quantity: number | null;
};

export type CustomerPointsSummary = {
  customerId: string;
  customerName: string;
  balance: number;
  entries: CustomerPointEntry[];
};

export type AuthSession = {
  id: string;
  familyId: string;
  createdAt: string;
  expiresAt: string;
};

export type ApiErrorLogEntry = {
  id: string;
  timestamp: string;
  code: string;
  statusCode: number;
  method: string;
  route: string | null;
  userId: string | null;
};

export type ActivityEvent = {
  id: string;
  action:
    | "SALE_CREATED"
    | "SALE_COMPLETED"
    | "SALE_EDITED"
    | "SALE_CANCELLED"
    | "SALE_DELETED"
    | "REFUND_ISSUED"
    | "TRANSFER_REQUESTED"
    | "TRANSFER_APPROVED"
    | "TRANSFER_RECEIVED"
    | "TRANSFER_CANCELLED"
    | "STOCK_ADJUSTED"
    | "USER_ROLE_CHANGED"
    | "USER_BANNED"
    | "USER_UNBANNED"
    | "USER_DELETED"
    | "PURCHASE_ORDERED"
    | "PURCHASE_RECEIVED"
    | "PURCHASE_CANCELLED"
    | "STOCK_COUNT_RECONCILED"
    | "STOCK_COUNT_RECOUNT_REQUESTED"
    | "PRODUCT_ARCHIVED"
    | "BRANCH_ARCHIVED"
    | "SUPPLIER_ARCHIVED"
    | "PRODUCT_RESTORED"
    | "BRANCH_RESTORED"
    | "SUPPLIER_RESTORED"
    | "CASH_SHIFT_OPENED"
    | "CASH_SHIFT_CLOSED"
    | "CASH_SHIFT_MOVEMENT_RECORDED"
    | "CASH_SHIFT_REVIEWED"
    | "PROMO_CODE_CREATED"
    | "PROMO_CODE_UPDATED"
    | "PROMO_CODE_DELETED"
    | "LOYALTY_POINTS_ADJUSTED"
    | "EXPENSE_CREATED"
    | "EXPENSE_UPDATED"
    | "EXPENSE_DELETED";
  subjectId: string;
  subjectLabel: string;
  actorId: string | null;
  actorName: string | null;
  branchName: string | null;
  destinationName: string | null;
  relatedId: string | null;
  amount: string | null;
  quantity: number | null;
  note: string | null;
  previousRole: AuthResponse["user"]["role"] | null;
  newRole: AuthResponse["user"]["role"] | null;
  createdAt: string;
};

export type ExecutiveSummary = {
  netSales: number;
  totalCogs: number;
  grossProfit: number;
  /** Cost of damaged, expired, and lost stock. */
  stockLosses: number;
  operatingExpenses: number;
  netProfit: number;
  /** Tax on the net sales. */
  taxCollected: number;
  /** With tax, unlike the sales. */
  paymentMix: Record<string, number>;
};

export type OperationalAlertItem = {
  type: "LOW_STOCK" | "TRANSFER_PENDING" | "STOCK_COUNT_REVIEW" | "CASH_VARIANCE";
  severity: "warning" | "danger";
  title: string;
  detail: string;
  href: string;
  branch?: string;
  quantity?: number;
  variance?: number;
};

export type OperationalAlerts = {
  total: number;
  lowStockCount: number;
  pendingTransfers: number;
  pendingStockCounts: number;
  cashVarianceShifts: number;
  items: OperationalAlertItem[];
};

export type ExpenseCategory = "RENT" | "UTILITIES" | "PAYROLL" | "SUPPLIES" | "MARKETING" | "OTHER";

export type Expense = {
  id: string;
  storeId: string;
  branchId: string | null;
  category: ExpenseCategory;
  amount: string;
  description: string;
  incurredAt: string;
  branch?: { id: string; name: string } | null;
  recordedBy?: AuthResponse["user"] | null;
};

export type CreateExpenseInput = {
  storeId: string;
  branchId?: string;
  category: ExpenseCategory;
  amount: number;
  description: string;
  incurredAt?: string;
};

/** Fields that are left out stay the same. */
export type UpdateExpenseInput = Partial<Omit<CreateExpenseInput, "storeId" | "branchId">> & { branchId?: string | null };

export type GiftCard = {
  id: string;
  storeId: string;
  code: string;
  initialBalance: string;
  balance: string;
  isActive: boolean;
  expiresAt?: string | null;
  customer?: { id: string; name: string } | null;
  transactions?: Array<{
    id: string;
    type: string;
    amount: string;
    note: string | null;
    createdAt: string;
  }>;
  createdAt: string;
};

export type CreateGiftCardInput = {
  storeId: string;
  code: string;
  initialBalance: number;
  customerId?: string;
  expiresAt?: string;
};

export type WebhookEndpoint = {
  id: string;
  storeId: string;
  url: string;
  events: string[];
  isActive: boolean;
  createdAt: string;
};

export type WebhookDelivery = {
  id: string;
  webhookEndpointId: string;
  event: string;
  statusCode: number | null;
  responseBody: string | null;
  success: boolean;
  attempts: number;
  createdAt: string;
};

export type BranchPerformanceRow = {
  id: string;
  name: string;
  storeName: string;
  archivedAt: string | null;
  grossSales: string;
  refunds: string;
  cancellations: string;
  netSales: string;
  cogs?: string;
  grossProfit?: string;
  grossMarginPct?: string;
  taxCollected?: string;
  stockLosses?: string;
  operatingExpenses?: string;
  netProfit?: string;
  completedOrders: number;
  knownStockUnits: number;
  unknownStockProducts: number;
};

export type BranchPerformanceResponse = Pick<BranchPerformanceQuery, "startDate" | "endDate"> & { branches: BranchPerformanceRow[] };

/** Amounts do not include the tax. */
export type TaxReportMonth = {
  month: string;
  sales: number;
  salesAmount: string;
  salesTax: string;
  returnsAmount: string;
  returnsTax: string;
  netAmount: string;
  untaxedAmount: string;
  netTax: string;
};

export type TaxReport = { year: number; months: TaxReportMonth[] };

export type HeldCartInput = {
  branchId: string;
  label: string;
  form: {
    orderNumber: string;
    status: "DRAFT" | "COMPLETED";
    customerId?: string;
    customerName?: string;
    paymentMethod: PaymentMethod;
    splitPayment: boolean;
    secondaryPaymentMethod: PaymentMethod;
    secondaryPaymentAmount: string;
    discountAmount: string;
    taxRate?: string;
    promoCode: string;
    pointsToRedeem: string;
    giftCardCode: string;
    lines: { productId: string; quantity: string }[];
  };
};

export type HeldCart = HeldCartInput & {
  id: string;
  storeId: string;
  createdAt: string;
  createdBy: { id: string; name: string | null } | null;
};

export type ImportCustomerRowInput = {
  name: string;
  email?: string;
  phone?: string;
  address?: string;
};

export type ImportCustomersInput = {
  storeId: string;
  dryRun?: boolean;
  rows: ImportCustomerRowInput[];
};

export type ImportCustomersResult = {
  dryRun: boolean;
  totalRows: number;
  validCount: number;
  errorCount: number;
  createdCount: number;
  errors: Array<{ row: number; name: string; reason: string }>;
};

export type DailyDigestResponse = {
  generatedAt: string;
  storeId: string | null;
  summary: ExecutiveSummary;
  alerts: {
    total: number;
    lowStockCount: number;
    pendingTransfers: number;
    pendingStockCounts: number;
    cashVarianceShifts: number;
  };
};

export type SendDailyDigestResponse = {
  sent: boolean;
  transport: string;
  webhookDeliveries: number;
  digest: DailyDigestResponse;
};

export type DailyDigestConfig = {
  id?: string;
  storeId: string | null;
  enabled: boolean;
  intervalHours: number;
  lastSentAt: string | null;
};

export type DailyDigestLog = {
  id: string;
  storeId: string | null;
  transport: string;
  webhookDeliveries: number;
  netSales: string;
  netProfit: string;
  alertTotal: number;
  status: string;
  createdAt: string;
};

export type CurrencyRate = {
  id: string;
  baseCurrency: string;
  quoteCurrency: string;
  rate: string;
  updatedAt: string;
};

export type ConsolidatedPnlStoreRow = {
  storeId: string;
  storeName: string;
  storeCurrency: string;
  rateApplied: number;
  missingRate: boolean;
  netSales: number;
  totalCogs: number;
  grossProfit: number;
  stockLosses: number;
  operatingExpenses: number;
  netProfit: number;
};

export type ConsolidatedPnlResponse = {
  baseCurrency: string;
  totals: {
    netSales: number;
    totalCogs: number;
    grossProfit: number;
    stockLosses: number;
    operatingExpenses: number;
    netProfit: number;
  };
  stores: ConsolidatedPnlStoreRow[];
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

export type StaffPerformanceRow = {
  userId: string;
  name: string;
  email: string;
  role: AuthResponse["user"]["role"];
  orderCount: number;
  grossSales: number;
  refunds: number;
  netSales: number;
  averageBasket: number;
  refundRatePct: number;
  estimatedCommission: number;
};

export type StaffPerformanceResponse = {
  commissionRate: number;
  leaderboard: StaffPerformanceRow[];
};

export type ProductPriceHistoryEntry = {
  id: string;
  productId: string;
  oldPrice: string;
  newPrice: string;
  oldCost: string;
  newCost: string;
  reason: string | null;
  createdAt: string;
  actor: AuthResponse["user"] | null;
};

export type PublicReceiptResponse = {
  orderNumber: string;
  status: SalesOrder["status"];
  subtotal: string;
  discountAmount: string;
  taxAmount: string;
  taxInclusive: boolean;
  totalAmount: string;
  refundedAmount: string;
  paymentMethod: PaymentMethod;
  createdAt: string;
  store: { name: string; currency: string; timezone: string };
  branch: { name: string; address: string | null };
  items: Array<{
    quantity: number;
    unitPrice: string;
    lineTotal: string;
    product: { name: string; sku: string };
  }>;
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

export type RotatedWebhookSecret = {
  id: string;
  storeId: string;
  url: string;
  secret: string;
  previousSecretExpiresAt: string;
  updatedAt: string;
};

export type ApiKeyRecord = {
  id: string;
  storeId: string;
  name: string;
  keyPrefix: string;
  scopes: string[];
  lastUsedAt: string | null;
  expiresAt: string | null;
  revokedAt: string | null;
  createdById: string | null;
  createdAt: string;
  updatedAt: string;
};

export type CreateApiKeyInput = {
  storeId: string;
  name: string;
  scopes: string[];
  expiresInDays?: number;
};

export type CreatedApiKey = ApiKeyRecord & {
  apiKey: string;
};

export type RotatedApiKey = ApiKeyRecord & {
  rotatedFromId: string;
  apiKey: string;
};

export type DeadLetterJob = {
  id: string;
  name: string;
  error: string;
  attempts: number;
  failedAt: string;
};

export type SystemHealthStatus = {
  status: string;
  database: string;
  uptime: number;
  responseTimeMs: number;
  memoryRssMb: number;
  nodeVersion: string;
  redisConfigured: boolean;
  cache?: { size: number; maxEntries: number; hits: number; misses: number; backend?: string };
  queue?: { queued: number; active: number; completed: number; failed: number; deadLetters: number; concurrency: number };
  deadLetters: DeadLetterJob[];
  timestamp: string;
};

export type TotpSetupResponse = {
  secret: string;
  otpauthUri: string;
  totpEnabled: boolean;
};

export type StatisticsResponse = {
  period: StatisticsPeriod;
  month: number;
  year: number;
  startDate: string;
  endDate: string;
  totals: {
    revenue: number;
    orderCount: number;
    unitsSold: number;
    productBuyCount: number;
    productReturnCount: number;
    customerCount: number;
  };
  mix: Array<{ label: string; value: number }>;
  series: Array<{
    date: string;
    revenue: number;
    orderCount: number;
    unitsSold: number;
    productBuyCount: number;
    productReturnCount: number;
    customerCount: number;
  }>;
};

export type SegmentCode = "ACTIVE" | "CHAMPION" | "AT_RISK" | "DORMANT" | "LAPSED" | "NONE";
export type CrmReport = {
  alternative: {sample:number;mae:string|null;precision:number|null;recall:number|null};
  until: string;
  count: number;
  cohorts: { start: string; cells: { period: string; count: number; revenue: string; retention: number | null; revenueRetention: number | null }[] }[];
  moves: { from: SegmentCode; to: SegmentCode; count: number }[];
  valueTest: { samples: number; mae: string | null; baselineMae: string | null };
  riskTest: { precision: number | null; recall: number | null; tp: number; tn: number; fp: number; fn: number };
  items: { id: string; name: string; profit: string; revenue: string; forecast: string | null; orders: number; activeDays: number; path: SegmentCode[];
    risk: { idle: number | null; cadence: number | null; score: number | null; band: "LOW" | "HIGH" | "MEDIUM" | "CRITICAL" | "NEW" } }[];
};
type TopUnits = { name: string; units: number }[];
export type CrmProfile = {
  snapshots: { until: string; policy: string; path: SegmentCode[] }[];
  name: string; start: string; until: string; points: number; count: number; retained: string; profit: string; average: string | null; per30: number;
  products: TopUnits; categories: TopUnits;
  events: { at: string; kind: "sale" | "refund" | "points"; reference: string; value: string }[];
};

export type Offer = {storeId:string;name:string;segment:string;startsAt:string;endsAt:string;budget:number;cost:number;discount:number};
export type OfferPreview = {quote:string;eligible:number;treated:number;control:number;reserved:string};
type Arm = {buyers:number;members:number;conversion:number;profit:string;revenue:string};
export type CampaignResult = {id:string;name:string;startsAt:string;endsAt:string;metrics:null|{treatment:Arm;control:Arm;revenueLift:string;profitLift:string;spend:string;roi:number|null;delta:number;low:number;high:number}};
export type Benefits = {tier:string;balance:number;expirable:number;redemption:number|null;liability:string;due:string|null;marketingOptIn:boolean;
  offers:{code:string;value:string;startsAt:string;expiresAt:string}[];
  complements:{anchor:string;sku:string;support:number;confidence:number;lift:number}[];
  alternatives:{anchor:string;sku:string;price:string}[]};
