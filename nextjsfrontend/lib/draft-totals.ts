export type DraftPricing = {
  manualDiscount?: string | number;
  discountAmount?: string | number;
  pointsRedeemed?: number;
  pointValue?: string | number;
  taxRate?: string | number;
  taxInclusive?: boolean;
  promoCode?: {
    type: "PERCENTAGE" | "FIXED";
    value: string | number;
    minOrderAmount: string | number;
  } | null;
};

// Sale input amounts and rates have at most two decimal places.
const cents = (value: number) => Math.round(value * 100);

/** Mirrors the API: using more points than this would lose the rest of their value. */
export function maxPointsFor(subtotal: number, manualDiscount: number, promoDiscount: number, pointValue: number) {
  const available = cents(subtotal) - cents(manualDiscount) - cents(promoDiscount);
  return cents(pointValue) > 0 ? Math.max(0, Math.floor(available / cents(pointValue))) : 0;
}

/** Mirrors calculateSaleTotals in the API. */
export function calculateOrderTotals({ subtotal, manualDiscount, promoDiscount, points, pointValue, taxRate, taxInclusive }: {
  subtotal: number;
  manualDiscount: number;
  promoDiscount: number;
  points: number;
  pointValue: number;
  taxRate: number;
  taxInclusive: boolean;
}) {
  const discount = Math.min(cents(subtotal), cents(manualDiscount) + cents(promoDiscount) + points * cents(pointValue));
  const taxable = Math.max(0, cents(subtotal) - discount);
  const rate = cents(taxRate);
  const tax = Math.round((taxable * rate) / (10_000 + (taxInclusive ? rate : 0)));
  return { subtotal, discountAmount: discount / 100, taxAmount: tax / 100, totalAmount: (taxable + (taxInclusive ? 0 : tax)) / 100 };
}

/** Mirrors the API, so the draft editor shows the total that saving will give. */
export function estimateDraftTotals(draft: DraftPricing, subtotal: number) {
  const manual = Number(draft.manualDiscount ?? 0);
  const points = draft.pointsRedeemed ?? 0;
  const pointValue = Number(draft.pointValue ?? 1);
  const promo = draft.promoCode;
  let promoDiscount: number;
  if (!promo) {
    // A deleted promo keeps the discount it last gave.
    promoDiscount = Math.max(0, Number(draft.discountAmount ?? 0) - manual - points * pointValue);
  } else if (subtotal < Number(promo.minOrderAmount)) {
    promoDiscount = 0;
  } else if (promo.type === "PERCENTAGE") {
    promoDiscount = Math.round(cents(subtotal) * cents(Number(promo.value)) / 10_000) / 100;
  } else {
    promoDiscount = Number(promo.value);
  }
  return calculateOrderTotals({ subtotal, manualDiscount: manual, promoDiscount, points: Math.min(points, maxPointsFor(subtotal, manual, promoDiscount, pointValue)), pointValue, taxRate: Number(draft.taxRate ?? 0), taxInclusive: draft.taxInclusive ?? false });
}
