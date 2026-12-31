import type { Branch, CreateSalesOrderInput, PaymentMethod } from "@/lib/api";
import type { OrderLine, priceOrderLines } from "./order-line-data";

export type NewOrderForm = {
  orderNumber: string;
  status: "DRAFT" | "COMPLETED";
  branchId: string;
  customerId: string;
  customerName?: string;
  paymentMethod: PaymentMethod;
  splitPayment: boolean;
  secondaryPaymentMethod: PaymentMethod;
  secondaryPaymentAmount: string;
  discountAmount: string;
  /** Null until it is changed here: the rate of the store counts then. */
  taxRate: string | null;
  promoCode: string;
  pointsToRedeem: string;
  giftCardCode: string;
  lines: OrderLine[];
};

type SaleTerms = {
  form: NewOrderForm;
  branch: Pick<Branch, "id" | "storeId">;
  pricedLines: ReturnType<typeof priceOrderLines>;
  primaryAmount: number;
  secondaryAmount: number;
  validSplit: boolean;
  discountValue: number;
  taxRateValue: number;
  taxInclusive: boolean;
  pointsToRedeem: number;
};

export function buildSaleInput({
  form,
  branch,
  pricedLines,
  primaryAmount,
  secondaryAmount,
  validSplit,
  discountValue,
  taxRateValue,
  taxInclusive,
  pointsToRedeem,
}: SaleTerms): CreateSalesOrderInput {
  return {
    orderNumber: form.orderNumber,
    status: form.status,
    storeId: branch.storeId,
    branchId: branch.id,
    customerId: form.customerId || undefined,
    paymentMethod: form.paymentMethod,
    payments:
      form.splitPayment && validSplit
        ? [
            { method: form.paymentMethod, amount: primaryAmount },
            { method: form.secondaryPaymentMethod, amount: secondaryAmount },
          ]
        : undefined,
    discountAmount: discountValue > 0 ? discountValue : undefined,
    // Always sent, so the sale has the terms that were shown here.
    taxRate: taxRateValue,
    taxInclusive,
    promoCode: form.promoCode.trim() || undefined,
    pointsToRedeem: pointsToRedeem || undefined,
    giftCardCode: form.giftCardCode.trim() || undefined,
    items: pricedLines.map(({ line, quantity, unitPrice }) => ({
      productId: line.productId,
      quantity,
      unitPrice: Number(unitPrice),
    })),
  };
}

export type SaleAttempt = { sale: string; key: string };

// Retain an attempt only while the same submission has no confirmed response.
export function matchingAttempt(
  input: CreateSalesOrderInput,
  previous: SaleAttempt | null,
  newKey: () => string,
): SaleAttempt {
  const sale = JSON.stringify(input);
  return previous?.sale === sale ? previous : { sale, key: newKey() };
}
