import type { PaymentMethod, SalesOrder, StockLossReason, StockMovement } from "./api";
import type { Role } from "./auth";

import * as account from "./locales/account.ts";
import * as activity from "./locales/activity.ts";
import * as analytics from "./locales/analytics.ts";
import * as campaigns from "./locales/campaigns.ts";
import * as catalog from "./locales/catalog.ts";
import * as common from "./locales/common.ts";
import * as crm from "./locales/crm.ts";
import * as customers from "./locales/customers.ts";
import * as finance from "./locales/finance.ts";
import * as insights from "./locales/insights.ts";
import * as integrations from "./locales/integrations.ts";
import * as operations from "./locales/operations.ts";
import * as orders from "./locales/orders.ts";
import * as overview from "./locales/overview.ts";
import * as payments from "./locales/payments.ts";
import * as purchasing from "./locales/purchasing.ts";
import * as stockCounts from "./locales/stockCounts.ts";
import * as supply from "./locales/supply.ts";

export type Language = "th" | "en";

export const translations = {
  th: {
    ...account.th,
    ...activity.th,
    ...analytics.th,
    ...campaigns.th,
    ...catalog.th,
    ...common.th,
    ...crm.th,
    ...customers.th,
    ...finance.th,
    ...insights.th,
    ...integrations.th,
    ...operations.th,
    ...orders.th,
    ...overview.th,
    ...payments.th,
    ...purchasing.th,
    ...stockCounts.th,
    ...supply.th,
  },
  en: {
    ...account.en,
    ...activity.en,
    ...analytics.en,
    ...campaigns.en,
    ...catalog.en,
    ...common.en,
    ...crm.en,
    ...customers.en,
    ...finance.en,
    ...insights.en,
    ...integrations.en,
    ...operations.en,
    ...orders.en,
    ...overview.en,
    ...payments.en,
    ...purchasing.en,
    ...stockCounts.en,
    ...supply.en,
  },
} as const;

export function preferredLanguage(value: string | null): Language {
  return value === "en" ? "en" : "th";
}

export type TranslationKey = keyof typeof translations.en;

export const salesOrderStatusLabels = {
  DRAFT: "draft",
  COMPLETED: "completed",
  CANCELLED: "orderCancelled",
  REFUNDED: "orderRefunded",
} as const satisfies Record<SalesOrder["status"], TranslationKey>;

export const paymentMethodLabels = {
  CASH: "paymentCash",
  CARD: "paymentCard",
  QR: "paymentQr",
  TRANSFER: "paymentTransfer",
  GIFT_CARD: "paymentGiftCard",
} as const satisfies Record<PaymentMethod, TranslationKey>;

export const roleLabels = {
  OWNER: "activityRoleOwner",
  MANAGER: "manager",
  STAFF: "activityRoleStaff",
} as const satisfies Record<Role, TranslationKey>;

export const stockMovementTypeLabels = {
  IN: "stockIn",
  OUT: "stockOut",
  ADJUSTMENT: "stockAdjustment",
  SALE: "stockSale",
  RETURN: "stockReturn",
} as const satisfies Record<StockMovement["type"], TranslationKey>;

export const stockLossReasonLabels = {
  DAMAGED: "stockLossDamaged",
  EXPIRED: "stockLossExpired",
  LOST: "stockLossLost",
  SUPPLIER_RETURN: "stockLossSupplierReturn",
} as const satisfies Record<StockLossReason, TranslationKey>;
