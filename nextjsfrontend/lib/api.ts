import type { AuthResponse, LoginInput, RegisterInput } from "./auth";
import { readResource } from "./resource-cache";

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3001/api";

type ApiOptions = RequestInit & {
  accessToken?: string;
  cacheRead?: boolean;
};

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
    readonly path?: string,
    readonly reference?: string,
  ) {
    super(message);
  }
}

export type PaginationQuery = {
  limit?: number;
  offset?: number;
  page?: number;
  search?: string;
  storeId?: string;
  branchId?: string;
};

export type SalesOrderQuery = PaginationQuery & { status?: SalesOrder["status"] };
export type PurchaseOrderQuery = PaginationQuery & { view?: "awaiting" | "received" };
export type StockCountQuery = PaginationQuery & { status?: StockCount["status"] };
export type CustomerDirectoryQuery = PaginationQuery & { segmentId?: string };

export type ActivityCategory = "SALES" | "REFUNDS" | "TRANSFERS" | "ADJUSTMENTS" | "ROLES";
export type ActivityQuery = PaginationQuery & {
  category?: ActivityCategory;
  startDate?: string;
  endDate?: string;
};

function toQueryString(query?: CustomerDirectoryQuery & ActivityQuery & { status?: string; view?: PurchaseOrderQuery["view"] }): string {
  if (!query) return "";
  const params = new URLSearchParams();
  if (query.limit !== undefined) params.set("limit", String(query.limit));
  if (query.offset !== undefined) params.set("offset", String(query.offset));
  if (query.page !== undefined) params.set("page", String(query.page));
  if (query.search?.trim()) params.set("search", query.search.trim());
  if (query.storeId) params.set("storeId", query.storeId);
  if (query.branchId) params.set("branchId", query.branchId);
  if (query.status) params.set("status", query.status);
  if (query.view) params.set("view", query.view);
  if (query.segmentId) params.set("segmentId", query.segmentId);
  if (query.category) params.set("category", query.category);
  if (query.startDate) params.set("startDate", query.startDate);
  if (query.endDate) params.set("endDate", query.endDate);
  const str = params.toString();
  return str ? `?${str}` : "";
}

function request<T>(path: string, { accessToken, cacheRead = true, ...options }: ApiOptions = {}): Promise<T> {
  const load = () => fetchResource<T>(path, options, accessToken);
  return accessToken && cacheRead && (!options.method || options.method === "GET") ? readResource(accessToken, path, load) : load();
}

async function fetchResource<T>(path: string, options: RequestInit, accessToken?: string): Promise<T> {
  const headers = new Headers(options.headers);
  headers.set("Content-Type", "application/json");

  if (accessToken) {
    headers.set("Authorization", `Bearer ${accessToken}`);
  }

  const response = await fetch(`${API_URL}${path}`, {
    ...options,
    headers,
  });

  const payload = await response.json().catch(() => null);

  if (!response.ok) {
    const message =
      typeof payload?.message === "string"
        ? payload.message
        : Array.isArray(payload?.message)
          ? payload.message.join(", ")
        : "Request failed";
    throw new ApiError(message, response.status, payload?.code, payload?.path, response.headers.get("X-Error-Id") ?? undefined);
  }

  return payload as T;
}

export const api = {
  activity(accessToken: string, query: ActivityQuery) {
    return request<{ events: ActivityEvent[]; hasMore: boolean }>(
      `/activity${toQueryString(query)}`,
      { accessToken, cacheRead: false, cache: "no-store" },
    );
  },
  register(input: RegisterInput) {
    return request<AuthResponse>("/auth/register", {
      method: "POST",
      body: JSON.stringify(input),
    });
  },
  login(input: LoginInput) {
    return request<AuthResponse>("/auth/login", {
      method: "POST",
      body: JSON.stringify(input),
    });
  },
  refresh(refreshToken: string) {
    return request<AuthResponse>("/auth/refresh", {
      method: "POST",
      body: JSON.stringify({ refreshToken }),
    });
  },
  logout(refreshToken: string) {
    return request<{ success: boolean }>("/auth/logout", {
      method: "POST",
      body: JSON.stringify({ refreshToken }),
    });
  },
  me(accessToken: string) {
    return request<AuthResponse["user"]>("/auth/me", { accessToken, cacheRead: false });
  },
  products(accessToken: string, query?: PaginationQuery) {
    return request<Product[]>(`/products${toQueryString(query)}`, { accessToken });
  },
  stores(accessToken: string) {
    return request<Store[]>("/stores", { accessToken });
  },
  updateStore(accessToken: string, id: string, input: Partial<Pick<Store, "name" | "code" | "description">>) {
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
  inventoryReorderRules(accessToken: string) {
    return request<InventoryReorderRule[]>("/inventory-stock/reorder-rules", { accessToken });
  },
  saveInventoryReorderRule(accessToken: string, input: InventoryReorderRuleInput) {
    return request<InventoryReorderRuleInput>("/inventory-stock/reorder-rules", { method: "PUT", accessToken, body: JSON.stringify(input) });
  },
  stockMovements(accessToken: string, query?: PaginationQuery) {
    return request<StockMovement[]>(`/stock-movements${toQueryString(query)}`, { accessToken });
  },
  customers(accessToken: string, query?: PaginationQuery) {
    return request<Customer[]>(`/customers${toQueryString(query)}`, { accessToken });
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
  salesOrders(accessToken: string, query?: SalesOrderQuery) {
    return request<SalesOrder[]>(`/sales-orders${toQueryString(query)}`, { accessToken });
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
  stockTransfers(accessToken: string, query?: PaginationQuery) {
    return request<StockTransfer[]>(`/stock-transfers${toQueryString(query)}`, { accessToken });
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
    const body = id ? { name: input.name, email: input.email, phone: input.phone } : input;
    return request<Supplier>(id ? `/suppliers/${id}` : "/suppliers", { method: id ? "PATCH" : "POST", accessToken, body: JSON.stringify(body) });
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
  branchPerformance(accessToken: string, input: BranchPerformanceQuery) {
    const params = new URLSearchParams({ startDate: input.startDate, endDate: input.endDate });
    if (input.storeId) params.set("storeId", input.storeId);
    return request<BranchPerformanceResponse>(`/statistics/branch-performance?${params.toString()}`, { accessToken, cacheRead: false });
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
  users(accessToken: string) {
    return request<AuthResponse["user"][]>("/users", { accessToken });
  },
  updateUser(accessToken: string, id: string, input: Partial<AuthResponse["user"]>) {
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
  archiveProduct(accessToken: string, id: string) {
    return request<Product>(`/products/${id}`, {
      method: "DELETE",
      accessToken,
    });
  },
  createBranch(accessToken: string, input: CreateBranchInput) {
    return request<Branch>("/branches", {
      method: "POST",
      accessToken,
      body: JSON.stringify(input),
    });
  },
  archiveBranch(accessToken: string, id: string) {
    return request<Branch>(`/branches/${id}`, {
      method: "DELETE",
      accessToken,
    });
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
  updateSalesOrder(accessToken: string, id: string, input: Partial<SalesOrder>) {
    return request<SalesOrder>(`/sales-orders/${id}`, {
      method: "PATCH",
      accessToken,
      body: JSON.stringify(input),
    });
  },
  refundSalesOrder(accessToken: string, id: string, refundId: string, items: SalesRefundQuantity[]) {
    return request<SalesOrderDetail>(`/sales-orders/${id}/refunds`, { method: "POST", accessToken, body: JSON.stringify({ refundId, items }) });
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
};

export type Store = {
  id: string;
  name: string;
  code: string | null;
  description?: string | null;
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
};

export type Product = {
  id: string;
  name: string;
  sku: string;
  description: string | null;
  price: string | number;
  cost: string | number;
  isActive: boolean;
  archivedAt: string | null;
  storeId: string;
  categoryId: string | null;
  store?: Store;
  category?: Category | null;
  createdAt: string;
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

export type InventoryReorderRule = InventoryReorderRuleInput & { product: Product; branch: Branch };

export type StockMovement = {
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

export type SupplierInput = { storeId: string; name: string; email: string | null; phone: string | null };
export type Supplier = SupplierInput & { id: string };
export type PurchaseQuantity = { productId: string; quantity: number };
export type CreatePurchaseOrderInput = {
  orderNumber: string;
  branchId: string;
  supplierId: string;
  items: (PurchaseQuantity & { unitCost: number })[];
};

export type PurchaseOrder = {
  id: string;
  orderNumber: string;
  status: "ORDERED" | "PARTIALLY_RECEIVED" | "RECEIVED";
  branch: Pick<Branch, "id" | "name" | "storeId">;
  supplier: Pick<Supplier, "id" | "name">;
  remainingQuantity: number;
  totalAmount: string;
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
  store?: Store;
  createdAt: string;
};

export type CustomerDirectory = {
  items: (Pick<Customer, "id" | "name" | "email" | "phone" | "storeId"> & { storeName: string; purchases: number; netSpend: string })[];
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

export type SalesOrder = {
  id: string;
  orderNumber: string;
  status: "DRAFT" | "COMPLETED" | "CANCELLED" | "REFUNDED";
  totalAmount: string | number;
  refundedAmount: string | number;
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

export type SalesOrderDetail = SalesOrder & {
  store: Pick<Store, "name">;
  items: NonNullable<SalesOrder["items"]>;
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

export type SalesOrderReportQuery = Pick<SalesOrderQuery, "search" | "branchId" | "status"> & { startDate: string; endDate: string };

export type SalesOrderReportRow = {
  orderNumber: string;
  createdAt: string;
  status: SalesOrder["status"];
  branchName: string;
  customerName: string;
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
  price: number;
  cost?: number;
  storeId: string;
  categoryId?: string;
  isActive?: boolean;
};

export type UpdateProductInput = Partial<Pick<CreateProductInput, "name" | "sku" | "price" | "cost">>;

export type CreateBranchInput = {
  name: string;
  code?: string;
  address?: string;
  storeId: string;
};

export type CreateStockMovementInput = {
  type: "IN" | "OUT" | "ADJUSTMENT" | "SALE" | "RETURN";
  quantity: number;
  productId: string;
  branchId: string;
  note?: string;
};

export type CreateCustomerInput = {
  name: string;
  email?: string;
  phone?: string;
  address?: string;
  storeId: string;
};

export type CreateSalesOrderInput = {
  orderNumber: string;
  status?: "DRAFT" | "COMPLETED";
  storeId: string;
  branchId: string;
  customerId?: string;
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
    | "USER_ROLE_CHANGED";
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

export type BranchPerformanceRow = {
  id: string;
  name: string;
  storeName: string;
  archivedAt: string | null;
  grossSales: string;
  refunds: string;
  cancellations: string;
  netSales: string;
  completedOrders: number;
  knownStockUnits: number;
  unknownStockProducts: number;
};

export type BranchPerformanceResponse = Pick<BranchPerformanceQuery, "startDate" | "endDate"> & { branches: BranchPerformanceRow[] };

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
