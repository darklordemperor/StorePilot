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

const round = (value: number) => Math.round(value * 100) / 100;

/** Mirrors the API: using more points than this would lose the rest of their value. */
export function maxPointsFor(subtotal: number, manualDiscount: number, promoDiscount: number, pointValue: number) {
  const cents = Math.round((subtotal - manualDiscount - promoDiscount) * 100);
  return Math.max(0, Math.floor(cents / Math.round(pointValue * 100)));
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
  const discountAmount = Math.min(subtotal, round(manualDiscount + promoDiscount + points * pointValue));
  const taxable = Math.max(0, round(subtotal - discountAmount));
  const taxAmount = taxInclusive ? round((taxable * taxRate) / (100 + taxRate)) : round(taxable * (taxRate / 100));
  return { subtotal, discountAmount, taxAmount, totalAmount: taxInclusive ? taxable : round(taxable + taxAmount) };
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
    promoDiscount = round((subtotal * Number(promo.value)) / 100);
  } else {
    promoDiscount = Number(promo.value);
  }
  return calculateOrderTotals({ subtotal, manualDiscount: manual, promoDiscount, points: Math.min(points, maxPointsFor(subtotal, manual, promoDiscount, pointValue)), pointValue, taxRate: Number(draft.taxRate ?? 0), taxInclusive: draft.taxInclusive ?? false });
}
