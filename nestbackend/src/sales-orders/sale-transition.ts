import { BadRequestException } from '@nestjs/common';
import { joinCashShift } from '../cash-shifts/shift-lock';
import type { Prisma } from '../generated/prisma/client';
import { SalesOrderStatus } from '../generated/prisma/enums';
import { releasePromoCode } from '../promo-codes/release-promo-code';
import { rebalanceDraftPayments } from './draft-payments';
import { reverseSalePoints } from './sale-points';
import { saleInclude } from './sale-selects';
import { SaleFulfillment } from './sale-fulfillment';

type Order = Prisma.SalesOrderGetPayload<{ include: typeof saleInclude }>;

export function saleAction(from: SalesOrderStatus, to?: SalesOrderStatus) {
  if (!to || from === to) return 'edit';
  if (from === 'DRAFT' && to === 'COMPLETED') return 'complete';
  if (from === 'DRAFT' && to === 'CANCELLED') return 'discard';
  if (from === 'COMPLETED' && to === 'CANCELLED') return 'cancel';
  if (from === 'COMPLETED' && to === 'REFUNDED') return 'refund';
  throw new BadRequestException(
    `Invalid status transition from ${from} to ${to}`,
  );
}

export async function applySaleAction(
  action: Exclude<ReturnType<typeof saleAction>, 'refund'>,
  tx: Prisma.TransactionClient,
  fulfillment: SaleFulfillment,
  existing: Order,
  actorId: string,
  customerId: string | undefined,
  giftCardId: string | null,
) {
  let completedAt: Date | undefined;
  let cancelledAt: Date | undefined;
  switch (action) {
    case 'complete':
      if (!existing.items.length) {
        throw new BadRequestException('Sales order requires at least one item');
      }
      completedAt = await joinCashShift(tx, existing.branchId);
      await fulfillment.completeSale(
        tx,
        {
          ...existing,
          customerId: customerId ?? existing.customerId,
          giftCardId,
          completedAt,
          // Drafts edited by older versions may have payments that no
          // longer add up to the total.
          payments: await rebalanceDraftPayments(
            tx,
            existing,
            existing.totalAmount,
          ),
        },
        actorId,
        `Approved sales order ${existing.orderNumber}`,
      );
      break;
    case 'cancel':
      cancelledAt = await joinCashShift(tx, existing.branchId);
      await fulfillment.reverseRemainingSale(
        tx,
        existing,
        actorId,
        `CANCELLED sales order ${existing.orderNumber}`,
        cancelledAt,
      );
      break;
    case 'discard':
      // No stock moved yet, but the draft may hold a promo use and points.
      cancelledAt = new Date();
      await releasePromoCode(tx, existing.promoCodeId);
      await reverseSalePoints(tx, existing);
      break;
  }
  return { completedAt, cancelledAt };
}
