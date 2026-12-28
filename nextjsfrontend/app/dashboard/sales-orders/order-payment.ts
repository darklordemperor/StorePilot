import type { PaymentMethod } from "@/lib/api";

export function usesGiftCard(form: {
  paymentMethod: PaymentMethod;
  splitPayment: boolean;
  secondaryPaymentMethod: PaymentMethod;
}) {
  return form.paymentMethod === "GIFT_CARD" || (form.splitPayment && form.secondaryPaymentMethod === "GIFT_CARD");
}

export function splitAmounts(total: number, split: boolean, input: string, promoReady: boolean) {
  const secondaryAmount = split ? Math.max(0, Math.round((Number(input) || 0) * 100) / 100) : 0;
  const primaryAmount = Math.round((total - secondaryAmount) * 100) / 100;
  const validSplit = !split || (secondaryAmount > 0 && primaryAmount > 0 && promoReady);
  return { primaryAmount, secondaryAmount, validSplit };
}
