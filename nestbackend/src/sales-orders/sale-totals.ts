import { Decimal } from '@prisma/client/runtime/client';
import type { Prisma } from '../generated/prisma/client';
import { type PaymentMethod, PointEntryType } from '../generated/prisma/enums';
import { promoDiscountFor } from '../promo-codes/promo-codes.service';
import { rebalanceDraftPayments } from './draft-payments';

import {
  roundMoney as round,
  cappedDiscount,
  saleTax,
} from '../common/amounts';

/** Using more points than this would lose the rest of their value. */
export function maxPointsFor(
  subtotal: number,
  manualDiscount: number,
  promoDiscount: number,
  pointValue: number,
) {
  const value = round(new Decimal(pointValue));
  if (!value.isPositive() || value.isZero()) return 0;
  const available = new Decimal(subtotal)
    .minus(manualDiscount)
    .minus(promoDiscount);
  return Math.max(0, round(available).div(value).floor().toNumber());
}

/** Prices a sale. The order form shows the same calculation while it is filled in. */
export function calculateSaleTotals(sale: {
  subtotal: number;
  manualDiscount: number;
  promoDiscount: number;
  pointsRedeemed: number;
  pointValue: number;
  taxRate: number;
  /** The prices already contain the tax, so it is shown but not added. */
  taxInclusive: boolean;
}) {
  const subtotal = new Decimal(sale.subtotal);
  const applied =
    sale.manualDiscount === 0 &&
    sale.promoDiscount === 0 &&
    sale.pointsRedeemed === 0 &&
    subtotal.gte(0)
      ? new Decimal(0)
      : cappedDiscount(
          subtotal,
          new Decimal(sale.pointValue)
            .times(sale.pointsRedeemed)
            .plus(sale.manualDiscount)
            .plus(sale.promoDiscount),
        );
  const taxable = Decimal.max(0, round(subtotal.minus(applied)));
  const tax = saleTax(taxable, sale.taxRate, sale.taxInclusive);
  return {
    subtotal: sale.subtotal,
    discountAmount: applied.toNumber(),
    taxAmount: tax.toNumber(),
    totalAmount: (sale.taxInclusive ? taxable : taxable.plus(tax)).toNumber(),
  };
}

export interface PricedDraft {
  id: string;
  orderNumber: string;
  paymentMethod: PaymentMethod;
  promoCodeId: string | null;
  pointsRedeemed: number;
  pointValue: Decimal;
  manualDiscount: Decimal;
  discountAmount: Decimal;
  taxRate: Decimal;
  taxInclusive: boolean;
}

/**
 * Prices a draft again after its items changed, keeping its discounts and tax.
 * Split payments are changed to match, and points that no longer fit go back to
 * the customer; the caller saves the returned totals.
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
          .minus(draft.pointValue.mul(draft.pointsRedeemed)),
      );
  const manualDiscount = draft.manualDiscount.toNumber();
  const pointValue = draft.pointValue.toNumber();
  const pointsRedeemed = Math.min(
    draft.pointsRedeemed,
    maxPointsFor(
      subtotal.toNumber(),
      manualDiscount,
      promoDiscount.toNumber(),
      pointValue,
    ),
  );
  if (pointsRedeemed < draft.pointsRedeemed) {
    // The draft may have another customer by now; these points are the payer's.
    const { customerId } = await tx.customerPointEntry.findFirstOrThrow({
      where: { salesOrderId: draft.id, type: PointEntryType.REDEEM },
      orderBy: { createdAt: 'asc' },
      select: { customerId: true },
    });
    await tx.customerPointEntry.create({
      data: {
        customerId,
        salesOrderId: draft.id,
        type: PointEntryType.REDEEM,
        points: draft.pointsRedeemed - pointsRedeemed,
        note: `Not needed on ${draft.orderNumber}`,
      },
    });
  }
  const totals = calculateSaleTotals({
    subtotal: subtotal.toNumber(),
    manualDiscount,
    promoDiscount: promoDiscount.toNumber(),
    pointsRedeemed,
    pointValue,
    taxRate: draft.taxRate.toNumber(),
    taxInclusive: draft.taxInclusive,
  });
  await rebalanceDraftPayments(tx, draft, totals.totalAmount);
  return { ...totals, pointsRedeemed };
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
