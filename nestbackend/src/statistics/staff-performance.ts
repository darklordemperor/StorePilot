import { percentageOf, roundMoney } from '../common/amounts';
import { Decimal } from '@prisma/client/runtime/client';
import { PrismaService } from '../prisma/prisma.service';
import { SalesOrderStatus } from '../generated/prisma/enums';
import { withoutTax } from './tax-share';

export async function staffPerformance(
  db: PrismaService,
  storeId?: string,
  rawRate = 2,
  startDate?: string,
  endDate?: string,
) {
  return mapStaffPerformance(
    await readStaffPerformance(db, storeId, rawRate, startDate, endDate),
  );
}

async function readStaffPerformance(
  db: PrismaService,
  storeId?: string,
  rawRate = 2,
  startDate?: string,
  endDate?: string,
) {
  const commissionRate = Math.min(
    50,
    Math.max(0, Number.isFinite(rawRate) ? rawRate : 2),
  );
  const createdAt: { gte?: Date; lt?: Date } = {};
  if (startDate && /^\d{4}-\d{2}-\d{2}$/.test(startDate)) {
    createdAt.gte = new Date(`${startDate}T00:00:00.000Z`);
  }
  if (endDate && /^\d{4}-\d{2}-\d{2}$/.test(endDate)) {
    const nextDay = new Date(`${endDate}T00:00:00.000Z`);
    nextDay.setUTCDate(nextDay.getUTCDate() + 1);
    createdAt.lt = nextDay;
  }
  const orders = await db.salesOrder.findMany({
    where: {
      status: {
        in: [SalesOrderStatus.COMPLETED, SalesOrderStatus.REFUNDED],
      },
      userId: { not: null },
      ...(storeId ? { storeId } : {}),
      ...(createdAt.gte || createdAt.lt ? { createdAt } : {}),
    },
    select: {
      userId: true,
      taxAmount: true,
      totalAmount: true,
      refundedAmount: true,
      user: { select: { id: true, name: true, email: true, role: true } },
    },
  });
  return { orders, commissionRate };
}

function mapStaffPerformance({
  orders,
  commissionRate,
}: Awaited<ReturnType<typeof readStaffPerformance>>) {
  const grouped = new Map<
    string,
    {
      userId: string;
      name: string;
      email: string;
      role: string;
      orderCount: number;
      grossSales: Decimal;
      refunds: Decimal;
    }
  >();
  for (const order of orders) {
    if (!order.userId || !order.user) continue;
    const entry = grouped.get(order.userId) ?? {
      userId: order.user.id,
      name: order.user.name || order.user.email,
      email: order.user.email,
      role: order.user.role,
      orderCount: 0,
      grossSales: new Decimal(0),
      refunds: new Decimal(0),
    };
    entry.orderCount += 1;
    // Commission is paid on sales, not on the tax.
    entry.grossSales = entry.grossSales.add(
      withoutTax(order.totalAmount, order),
    );
    entry.refunds = entry.refunds.add(withoutTax(order.refundedAmount, order));
    grouped.set(order.userId, entry);
  }

  const leaderboard = Array.from(grouped.values())
    .map((row) => {
      const gross = roundMoney(row.grossSales);
      const returned = roundMoney(row.refunds);
      const net = Decimal.max(0, gross.minus(returned));
      const grossSales = gross.toNumber();
      const refunds = returned.toNumber();
      const netSales = net.toNumber();
      const averageBasket =
        row.orderCount > 0 ? roundMoney(net.div(row.orderCount)).toNumber() : 0;
      const refundRatePct = gross.gt(0)
        ? roundMoney(returned.times(100).div(gross)).toNumber()
        : 0;
      const estimatedCommission = roundMoney(
        percentageOf(net, commissionRate),
      ).toNumber();
      return {
        ...row,
        grossSales,
        refunds,
        netSales,
        averageBasket,
        refundRatePct,
        estimatedCommission,
      };
    })
    .sort((a, b) => b.netSales - a.netSales);

  return { commissionRate, leaderboard };
}
