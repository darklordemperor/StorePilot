import { NotFoundException } from '@nestjs/common';
import { Decimal } from '@prisma/client/runtime/client';
import type { TransactionClient } from '../../inventory/inventory-domain.service';
import { withoutTax } from '../../statistics/tax-share';
import { period } from '../../supply/health';
import { resolveStoreTimezone } from '../../common/timezone';

interface Purchase {
  totalAmount: Decimal;
  refundedAmount: Decimal;
  taxAmount: Decimal;
  status: string;
  items: {
    quantity: number;
    refundedQuantity: number;
    unitCost: Decimal;
    product: { sku: string; category: { name: string } | null };
  }[];
}
function top(counts: Map<string, number>) {
  return [...counts]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 5)
    .map(([name, units]) => ({ name, units }));
}
export function summarize(orders: Purchase[], days: number) {
  let retained = new Decimal(0),
    profit = new Decimal(0),
    count = 0;
  const products = new Map<string, number>(),
    categories = new Map<string, number>();
  for (const o of orders) {
    const kept = new Decimal(o.totalAmount).sub(o.refundedAmount);
    if (o.status !== 'COMPLETED' || kept.lte(0)) continue;
    count++;
    retained = retained.add(kept);
    profit = profit.add(withoutTax(kept, o));
    for (const item of o.items) {
      const units = item.quantity - item.refundedQuantity;
      if (units <= 0) continue;
      profit = profit.sub(new Decimal(item.unitCost).mul(units));
      const { sku, category } = item.product;
      products.set(sku, (products.get(sku) ?? 0) + units);
      if (category)
        categories.set(
          category.name,
          (categories.get(category.name) ?? 0) + units,
        );
    }
  }
  return {
    count,
    retained: retained.toFixed(2),
    profit: profit.toFixed(2),
    average: count ? retained.div(count).toFixed(2) : null,
    per30: Number(((count * 30) / days).toFixed(2)),
    products: top(products),
    categories: top(categories),
  };
}

export async function profile(
  tx: TransactionClient,
  storeId: string,
  customerId: string,
  days: number,
) {
  const customer = await tx.customer.findFirst({
    where: { id: customerId, storeId },
    select: { name: true },
  });
  if (!customer) throw new NotFoundException('Customer not found');
  const w = period(new Date(), await resolveStoreTimezone(tx, storeId), days);
  const range = { gte: w.from, lt: w.end };
  const orders = await tx.salesOrder.findMany({
    where: {
      storeId,
      customerId,
      status: { in: ['COMPLETED', 'REFUNDED'] },
      completedAt: range,
    },
    select: {
      orderNumber: true,
      completedAt: true,
      status: true,
      totalAmount: true,
      refundedAmount: true,
      taxAmount: true,
      items: {
        where: { product: { storeId } },
        select: {
          quantity: true,
          refundedQuantity: true,
          unitCost: true,
          product: {
            select: { sku: true, category: { select: { name: true } } },
          },
        },
      },
    },
    orderBy: [{ completedAt: 'desc' }, { id: 'desc' }],
  });
  const refunds = await tx.salesRefund.findMany({
    where: { salesOrder: { storeId, customerId }, createdAt: range },
    select: {
      amount: true,
      createdAt: true,
      salesOrder: { select: { orderNumber: true } },
    },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: 30,
  });
  const points = await tx.customerPointEntry.findMany({
    where: { customerId, createdAt: range },
    select: { type: true, points: true, createdAt: true },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: 30,
  });
  const balance = await tx.customerPointEntry.aggregate({
    where: { customerId },
    _sum: { points: true },
  });
  const events = [
    ...orders.slice(0, 30).map((o) => ({
      at: o.completedAt!,
      kind: 'sale',
      reference: o.orderNumber,
      value: o.totalAmount.toFixed(2),
    })),
    ...refunds.map((r) => ({
      at: r.createdAt,
      kind: 'refund',
      reference: r.salesOrder?.orderNumber ?? '',
      value: r.amount.toFixed(2),
    })),
    ...points.map((p) => ({
      at: p.createdAt,
      kind: 'points',
      reference: p.type,
      value: String(p.points),
    })),
  ]
    .sort((a, b) => b.at.getTime() - a.at.getTime())
    .slice(0, 30);
  return {
    snapshots: await tx.customerSegmentSnapshot.findMany({
      where: { customerId },
      orderBy: [{ createdAt: 'desc' }, { policy: 'asc' }],
      take: 12,
      select: { until: true, policy: true, path: true },
    }),
    name: customer.name,
    start: w.start,
    until: w.until,
    points: balance._sum.points ?? 0,
    ...summarize(orders, days),
    events,
  };
}
