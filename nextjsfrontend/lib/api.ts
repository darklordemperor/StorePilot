import { financeApi } from "./api/finance";
import { operationsApi } from "./api/operations";
import { authApi } from "./api/auth";
import { catalogApi } from "./api/catalog";
import { stockApi } from "./api/stock";
import { customersApi } from "./api/customers";
import { salesApi } from "./api/sales";
import { supplyApi } from "./api/supply";
import { reportsApi } from "./api/reports";

export { ApiError } from "./api-error";
export { API_BASE_URL, resolveProductImageUrl } from "./api/client";
export * from "./api/queries.types";
export type {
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
  ConsolidatedPnlStoreRow,
  ConsolidatedPnlResponse,
} from "./api/finance.types";
export * from "./api/catalog.types";
export * from "./api/stock.types";
export * from "./api/supply.types";
export * from "./api/customers.types";
export * from "./api/sales.types";
export * from "./api/reports.types";
export * from "./api/operations.types";

export const api = {
  ...financeApi,
  ...operationsApi,
  ...authApi,
  ...catalogApi,
  ...stockApi,
  ...customersApi,
  ...salesApi,
  ...supplyApi,
  ...reportsApi,
};
