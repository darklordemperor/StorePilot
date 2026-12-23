import { Decimal } from '@prisma/client/runtime/client';
import type { Prisma } from '../generated/prisma/client';
import type { PaymentMethod } from '../generated/prisma/enums';
import { promoDiscountFor } from '../promo-codes/promo-codes.service';
import { rebalanceDraftPayments } from './draft-payments';

const round = (value: number) => Math.round(value * 100) / 100;

/** Prices a sale. The order form shows the same calculation while it is filled in. */
export function calculateSaleTotals(sale: {
  subtotal: number;
  manualDiscount: number;
  promoDiscount: number;
  pointsRedeemed: number;
  taxRate: number;
}) {
  const discountAmount = Math.min(
    sale.subtotal,
    round(sale.manualDiscount + sale.promoDiscount + sale.pointsRedeemed),
  );
  const taxable = Math.max(0, round(sale.subtotal - discountAmount));
  const taxAmount = round(taxable * (sale.taxRate / 100));
  return {
    subtotal: sale.subtotal,
    discountAmount,
    taxAmount,
    totalAmount: round(taxable + taxAmount),
  };
}

export interface PricedDraft {
  id: string;
  paymentMethod: PaymentMethod;
  promoCodeId: string | null;
  pointsRedeemed: number;
  manualDiscount: Decimal;
  discountAmount: Decimal;
  taxRate: Decimal;
}

/**
 * Prices a draft again after its items changed, keeping its discounts and tax.
 * Split payments are changed to match; the caller saves the returned totals.
 */
export async function repriceDraft(
  tx: Prisma.TransactionClient,
  draft: PricedDraft,
  subtotal: Decimal,
) {
  const promo = draft.promoCodeId
    ? await tx.promoCode.findUnique({ where: { id: draft.promoCodeId } })
    : null;
  // Expiry and usage limits were checked when the draft claimed the code. The
  // minimum order amount depends on the items, so it is checked again. Deleting
  // a promo clears promoCodeId, and its last discount then stays as it was.
  const promoDiscount = promo
    ? subtotal.lt(promo.minOrderAmount)
      ? new Decimal(0)
      : promoDiscountFor(promo, subtotal)
    : Decimal.max(
        0,
        draft.discountAmount
          .minus(draft.manualDiscount)
          .minus(draft.pointsRedeemed),
      );
  const totals = calculateSaleTotals({
    subtotal: subtotal.toNumber(),
    manualDiscount: draft.manualDiscount.toNumber(),
    promoDiscount: promoDiscount.toNumber(),
    pointsRedeemed: draft.pointsRedeemed,
    taxRate: draft.taxRate.toNumber(),
  });
  await rebalanceDraftPayments(tx, draft, totals.totalAmount);
  return totals;
}

/** Reads the draft's saved items and stores its new totals. */
export async function saveDraftTotals(
  tx: Prisma.TransactionClient,
  draft: PricedDraft,
) {
  const { _sum } = await tx.salesOrderItem.aggregate({
    where: { salesOrderId: draft.id },
    _sum: { lineTotal: true },
  });
  return tx.salesOrder.update({
    where: { id: draft.id },
    data: await repriceDraft(tx, draft, _sum.lineTotal ?? new Decimal(0)),
  });
}
