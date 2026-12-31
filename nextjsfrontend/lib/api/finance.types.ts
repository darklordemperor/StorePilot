import type { AuthResponse } from "../auth";
import type { Branch } from "./catalog.types";
import type { PaymentMethod } from "./sales.types";

type Evidence = { expected: string | null; actual: string | null; version: number };
export type FinanceFinding = Evidence & {
  id: string;
  code: string;
  subject: string;
  branchId: string;
  lastSeen: string;
  reviewedAt: string | null;
  clearedAt: string | null;
};
export type FinanceReview = Evidence & { id: string; note: string; actorId: string; createdAt: string };
export type FinanceList = {
  scan: { lastSuccess: string; driftCount: number; truncated: boolean } | null;
  items: FinanceFinding[];
  hasNext: boolean;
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
export type UpdateExpenseInput = Partial<Omit<CreateExpenseInput, "storeId" | "branchId">> & {
  branchId?: string | null;
};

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
