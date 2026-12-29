import { ConflictException, NotFoundException } from '@nestjs/common';
import { Decimal } from '@prisma/client/runtime/client';
import type { TransactionClient } from '../../inventory/inventory-domain.service';
import { lockCustomerPoints } from '../lock-customer-points';

export function tier(receipts: string) {
  const sum = new Decimal(receipts);
  return sum.gte(10000)
    ? 'PLATINUM'
    : sum.gte(5000)
      ? 'GOLD'
      : sum.gte(1000)
        ? 'SILVER'
        : 'BRONZE';
}
export function benefits(
  balance: number,
  earned: number,
  spent: number,
  value: Decimal,
  last: Date | null,
  now = Date.now(),
) {
  const due = last ? new Date(last.getTime() + 365 * 86400000) : null;
  return {
    balance,
    earned,
    spent,
    redemption: earned ? Number(((100 * spent) / earned).toFixed(2)) : null,
    liability: value.mul(Math.max(0, balance)).toFixed(2),
    due: balance > 0 ? due : null,
    expirable: balance > 0 && due && due.getTime() <= now ? balance : 0,
  };
}
export async function loyalty(
  tx: TransactionClient,
  storeId: string,
  customerId: string,
) {
  const customer = await tx.customer.findFirst({
    where: { id: customerId, storeId },
    select: { store: { select: { pointValue: true } } },
  });
  if (!customer) throw new NotFoundException('Customer not found');
  const rows = await tx.customerPointEntry.groupBy({
    by: ['type'],
    where: { customerId },
    _sum: { points: true },
    _max: { createdAt: true },
  });
  const last = rows.reduce<Date | null>(
    (d, r) =>
      r._max.createdAt && (!d || r._max.createdAt > d) ? r._max.createdAt : d,
    null,
  );
  const sum = (type?: string) =>
    rows.reduce(
      (n, r) => n + (!type || r.type === type ? (r._sum.points ?? 0) : 0),
      0,
    );
  const spend = await tx.$queryRaw<
    { net: string }[]
  >`SELECT coalesce(sum("totalAmount"-"refundedAmount"),0)::text net FROM "SalesOrder"
 WHERE "storeId"=${storeId} AND "customerId"=${customerId} AND status='COMPLETED' AND "completedAt" BETWEEN now()-interval '365 days' AND now()`;
  return {
    tier: tier(spend[0].net),
    ...benefits(
      sum(),
      sum('EARN'),
      Math.max(0, -sum('REDEEM')),
      customer.store.pointValue,
      last,
    ),
  };
}
export async function expire(
  tx: TransactionClient,
  storeId: string,
  id: string,
  expected: number,
  actor: string,
) {
  await lockCustomerPoints(tx, id);
  const summary = await loyalty(tx, storeId, id);
  if (!summary.expirable || summary.expirable !== expected)
    throw new ConflictException('Refresh the balance before expiring points');
  await tx.customerPointEntry.create({
    data: {
      customerId: id,
      points: -expected,
      type: 'ADJUSTMENT',
      note: '365-day inactivity expiry by ' + actor,
    },
  });
  return { expired: expected };
}
