import type { operations } from "../../contracts/storepilot";
import type { JsonResult } from "./contract-client";
import type { AuthResponse } from "../auth";
import type { SalesOrderQuery } from "./queries.types";
import type { Store, Branch, Product } from "./catalog.types";
import type { StockMovement } from "./stock.types";
import type { Customer } from "./customers.types";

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
  items: {
    id: string;
    salesOrderItemId: string | null;
    productId: string;
    quantity: number;
    amount: string;
  }[];
};

export type SalesOrderSummary = JsonResult<operations["SalesOrdersController_summarize"]>;

export type SalesOrderReportQuery = Pick<SalesOrderQuery, "search" | "branchId" | "status" | "storeId"> & {
  startDate: string;
  endDate: string;
};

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

export type UpdateDraftItemsInput = {
  updatedAt: string;
  items: Array<{ id?: string; productId: string; quantity: number }>;
};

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
