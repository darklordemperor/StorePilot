import { Decimal } from '@prisma/client/runtime/client';
import { PurchaseOrderStatus } from '../generated/prisma/enums';
import { PrismaService } from '../prisma/prisma.service';
import { PurchaseDecimal } from './purchase-totals';

function supplierOrders(prisma: PrismaService, storeId?: string) {
  return prisma.purchaseOrder.findMany({
    where: storeId ? { branch: { storeId } } : undefined,
    include: {
      supplier: { select: { id: true, name: true, leadTimeDays: true } },
      items: {
        select: { quantity: true, receivedQuantity: true, unitCost: true },
      },
      receipts: {
        orderBy: { createdAt: 'desc' },
        take: 1,
        select: { createdAt: true },
      },
    },
  });
}

export async function supplierScorecard(
  prisma: PrismaService,
  storeId?: string,
) {
  const orders = await supplierOrders(prisma, storeId);

  const grouped = new Map<
    string,
    {
      supplierId: string;
      supplierName: string;
      leadTimeDays: number;
      orderCount: number;
      openOrders: number;
      cancelledOrders: number;
      totalSpend: Decimal;
      orderedUnits: number;
      receivedUnits: number;
      evaluatedDeliveries: number;
      onTimeDeliveries: number;
    }
  >();

  for (const order of orders) {
    const entry = grouped.get(order.supplier.id) ?? {
      supplierId: order.supplier.id,
      supplierName: order.supplier.name,
      leadTimeDays: order.supplier.leadTimeDays ?? 3,
      orderCount: 0,
      openOrders: 0,
      cancelledOrders: 0,
      totalSpend: new PurchaseDecimal(0),
      orderedUnits: 0,
      receivedUnits: 0,
      evaluatedDeliveries: 0,
      onTimeDeliveries: 0,
    };
    entry.orderCount += 1;
    if (
      order.status === PurchaseOrderStatus.ORDERED ||
      order.status === PurchaseOrderStatus.PARTIALLY_RECEIVED
    ) {
      entry.openOrders += 1;
    }
    if (order.status === PurchaseOrderStatus.CANCELLED) {
      entry.cancelledOrders += 1;
    }
    for (const item of order.items) {
      entry.orderedUnits += item.quantity;
      entry.receivedUnits += item.receivedQuantity;
      const units =
        order.status === PurchaseOrderStatus.CANCELLED
          ? item.receivedQuantity
          : item.quantity;
      entry.totalSpend = entry.totalSpend.plus(
        new PurchaseDecimal(item.unitCost).times(units),
      );
    }
    if (
      order.status === PurchaseOrderStatus.RECEIVED &&
      order.receipts.length > 0
    ) {
      entry.evaluatedDeliveries += 1;
      const deadline =
        order.createdAt.getTime() +
        (order.promisedDays ?? entry.leadTimeDays) * 86_400_000;
      if (order.receipts[0].createdAt.getTime() <= deadline) {
        entry.onTimeDeliveries += 1;
      }
    }
    grouped.set(order.supplier.id, entry);
  }

  const round2 = (n: number) => Math.round(n * 100) / 100;
  return Array.from(grouped.values())
    .map((row) => ({
      supplierId: row.supplierId,
      supplierName: row.supplierName,
      leadTimeDays: row.leadTimeDays,
      orderCount: row.orderCount,
      openOrders: row.openOrders,
      cancelledOrders: row.cancelledOrders,
      totalSpend: Number(row.totalSpend.toFixed(2)),
      fulfillmentPct:
        row.orderedUnits > 0
          ? round2((row.receivedUnits / row.orderedUnits) * 100)
          : 0,
      onTimeRatePct:
        row.evaluatedDeliveries > 0
          ? round2((row.onTimeDeliveries / row.evaluatedDeliveries) * 100)
          : null,
    }))
    .sort((a, b) => b.totalSpend - a.totalSpend);
}
