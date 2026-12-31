import type { AuthResponse } from "../auth";
export type StatisticsPeriod = "week" | "month" | "year";

export type StatisticsQuery = {
  period: StatisticsPeriod;
  month?: number;
  year?: number;
};

export type BranchPerformanceQuery = { startDate: string; endDate: string; storeId?: string };
type SalesPoint = {
  orders: number;
  gross: string;
  refunds: string;
  net: string;
  fullRefunds: number;
  partialRefunds: number;
  netPerOrder: string | null;
  refundPct: string | null;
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

type Margin = {
  net: string;
  cogs: string | null;
  expenses: string;
  profit: string | null;
  missingCost: boolean;
};

export type ForecastReport = {
  anomalies: {
    day: string;
    kind: "SPIKE" | "DROP";
    actual: string;
    baseline: string;
    changePct: string;
    samples: number;
    noOrders: boolean;
  }[];
  storeSegments: {
    segment: "CHAMPION" | "ACTIVE" | "AT_RISK" | "DORMANT";
    customers: number;
    orders: number;
    retained: string;
    meanRecency: number;
  }[];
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
    age: {
      status: "DEAD" | "ACTIVE" | "EMPTY" | "NEW";
      idleDays: number;
      lastSale: string | null;
      tiedCost: string;
    };
    reorder: {
      position: number;
      coverage: number;
      trigger: number;
      target: number;
      suggested: number;
    } | null;
  }>;
};

export type SalesTrends = {
  storeId: string;
  currency: string;
  timezone: string;
  current: SalesPoint & BranchPerformanceQuery;
  previous: SalesPoint & BranchPerformanceQuery;
  netChange: string;
  netChangePct: string | null;
  series: (SalesPoint & { date: string })[];
  bySales: ProductRank[];
  byUnits: ProductRank[];
  productNet: string;
  unallocatedNet: string;
  customers: {
    newBuyers: number;
    returningBuyers: number;
    guestOrders: number;
    guestNet: string;
    identifiedNet: string;
  };
  branches: {
    id: string;
    name: string;
    current: string;
    previous: string;
    orders: number;
    previousOrders: number;
  }[];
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

export type BranchPerformanceResponse = Pick<BranchPerformanceQuery, "startDate" | "endDate"> & {
  branches: BranchPerformanceRow[];
};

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
