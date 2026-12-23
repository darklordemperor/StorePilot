export type DraftPricing = {
  manualDiscount?: string | number;
  discountAmount?: string | number;
  pointsRedeemed?: number;
  taxRate?: string | number;
  promoCode?: {
    type: "PERCENTAGE" | "FIXED";
    value: string | number;
    minOrderAmount: string | number;
  } | null;
};

const round = (value: number) => Math.round(value * 100) / 100;

/** Mirrors the API: a point takes one unit off, and more than this would be lost. */
export function maxPointsFor(subtotal: number, manualDiscount: number, promoDiscount: number) {
  return Math.max(0, Math.floor(round(subtotal - manualDiscount - promoDiscount)));
}

/** Mirrors calculateSaleTotals in the API. */
export function calculateOrderTotals({ subtotal, manualDiscount, promoDiscount, points, taxRate }: {
  subtotal: number;
  manualDiscount: number;
  promoDiscount: number;
  points: number;
  taxRate: number;
}) {
  const discountAmount = Math.min(subtotal, round(manualDiscount + promoDiscount + points));
  const taxable = Math.max(0, round(subtotal - discountAmount));
  const taxAmount = round(taxable * (taxRate / 100));
  return { subtotal, discountAmount, taxAmount, totalAmount: round(taxable + taxAmount) };
}

/** Mirrors the API, so the draft editor shows the total that saving will give. */
export function estimateDraftTotals(draft: DraftPricing, subtotal: number) {
  const manual = Number(draft.manualDiscount ?? 0);
  const points = draft.pointsRedeemed ?? 0;
  const promo = draft.promoCode;
  let promoDiscount: number;
  if (!promo) {
    // A deleted promo keeps the discount it last gave.
    promoDiscount = Math.max(0, Number(draft.discountAmount ?? 0) - manual - points);
  } else if (subtotal < Number(promo.minOrderAmount)) {
    promoDiscount = 0;
  } else if (promo.type === "PERCENTAGE") {
    promoDiscount = round((subtotal * Number(promo.value)) / 100);
  } else {
    promoDiscount = Number(promo.value);
  }
  return calculateOrderTotals({ subtotal, manualDiscount: manual, promoDiscount, points: Math.min(points, maxPointsFor(subtotal, manual, promoDiscount)), taxRate: Number(draft.taxRate ?? 0) });
}
