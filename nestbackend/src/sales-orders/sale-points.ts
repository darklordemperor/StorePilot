import { Decimal } from '@prisma/client/runtime/client';
import type { Prisma } from '../generated/prisma/client';
import { PointEntryType } from '../generated/prisma/enums';

type PointEntry = { customerId: string; type: PointEntryType; points: number };

/** Ledger entries that leave the customer with only the points of the share they keep. */
export function planPointReversals(
  entries: PointEntry[],
  keptShare: Decimal,
): { customerId: string; points: number }[] {
  const customerIds = [...new Set(entries.map((entry) => entry.customerId))];
  return customerIds.flatMap((customerId) => {
    const ofType = (type: PointEntryType) =>
      entries.filter(
        (entry) => entry.customerId === customerId && entry.type === type,
      );
    const sum = (type: PointEntryType, sign: 1 | -1) =>
      ofType(type)
        .filter((entry) => entry.points * sign > 0)
        .reduce((total, entry) => total + Math.abs(entry.points), 0);
    const earned = sum(PointEntryType.EARN, 1);
    // A draft that became smaller already gave some of its points back.
    const spent = -ofType(PointEntryType.REDEEM).reduce(
      (total, entry) => total + entry.points,
      0,
    );
    // Partial refunds round in the store's favour; the last one settles the rest.
    const takeBack =
      earned -
      keptShare.times(earned).floor().toNumber() -
      sum(PointEntryType.REVERSAL, -1);
    const giveBack =
      spent -
      keptShare.times(spent).ceil().toNumber() -
      sum(PointEntryType.REVERSAL, 1);
    // Kept as separate entries so a later refund can tell the two apart.
    return [giveBack, -takeBack]
      .filter((points, index) => (index === 0 ? points > 0 : points < 0))
      .map((points) => ({ customerId, points }));
  });
}

/**
 * Call with the order locked. The balance may go below zero when the customer
 * has already spent the points this sale earned.
 */
export async function reverseSalePoints(
  tx: Prisma.TransactionClient,
  order: { id: string; orderNumber: string },
  keptShare = new Decimal(0),
) {
  const entries = await tx.customerPointEntry.findMany({
    where: { salesOrderId: order.id },
    select: { customerId: true, type: true, points: true },
  });
  const reversals = planPointReversals(entries, keptShare);
  if (!reversals.length) return;
  await tx.customerPointEntry.createMany({
    data: reversals.map((reversal) => ({
      ...reversal,
      salesOrderId: order.id,
      type: PointEntryType.REVERSAL,
      note: `Reversed from ${order.orderNumber}`,
    })),
  });
}
