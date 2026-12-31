import { Decimal } from '@prisma/client/runtime/client';
import { calculateShiftTotals } from '../cash-shifts/shift-totals';
import { PrismaService } from '../prisma/prisma.service';
import { writtenOffReasons } from './branch-performance.query';
import { withoutTax } from './tax-share';
import { summaryOrders } from './summary-orders';

/** Sales and profit without the sales tax, which belongs to the state. */
export async function executiveSummary(db: PrismaService, storeId?: string) {
  return mapExecutiveSummary(await readExecutiveSummary(db, storeId));
}

async function readExecutiveSummary(db: PrismaService, storeId?: string) {
  const [{ orders, cost }, expensesAgg, [losses]] = await Promise.all([
    summaryOrders(db, storeId),
    db.expense.aggregate({
      where: storeId ? { storeId } : undefined,
      _sum: { amount: true },
    }),
    db.$queryRaw<{ value: string }[]>`
        SELECT COALESCE(SUM(m."quantity" * COALESCE(m."unitCost", 0)), 0)::text AS value
        FROM "StockMovement" m JOIN "Branch" b ON b."id" = m."branchId"
        WHERE m."reason"::text = ANY(${writtenOffReasons}::text[])
          AND (${storeId ?? null}::text IS NULL OR b."storeId" = ${storeId ?? null}::text)
      `,
  ]);
  return { orders, cost, expensesAgg, losses };
}

function mapExecutiveSummary({
  orders,
  cost,
  expensesAgg,
  losses,
}: Awaited<ReturnType<typeof readExecutiveSummary>>) {
  let received = new Decimal(0);
  let sales = new Decimal(0);
  const cogs = new Decimal(cost);
  for (const order of orders) {
    const kept = new Decimal(order.totalAmount).sub(order.refundedAmount);
    received = received.add(kept);
    sales = sales.add(withoutTax(kept, order));
  }
  // Refunds leave the method that a cash shift takes them from, so the
  // methods add up to the net sales and their tax.
  const { byMethod } = calculateShiftTotals(
    orders,
    new Date(0),
    new Date(8.64e15),
  );

  const money = (value: Decimal) => value.toDecimalPlaces(2).toNumber();
  // Rounded first, so the shown figures add up.
  const netSales = sales.toDecimalPlaces(2);
  const totalCogs = cogs.toDecimalPlaces(2);
  const stockLosses = new Decimal(losses.value).toDecimalPlaces(2);
  const operatingExpenses = new Decimal(expensesAgg._sum.amount ?? 0);
  const grossProfit = netSales.sub(totalCogs);

  return {
    netSales: money(netSales),
    taxCollected: money(received.sub(netSales)),
    totalCogs: money(totalCogs),
    grossProfit: money(grossProfit),
    stockLosses: money(stockLosses),
    operatingExpenses: money(operatingExpenses),
    netProfit: money(grossProfit.sub(stockLosses).sub(operatingExpenses)),
    paymentMix: Object.fromEntries(
      Object.entries(byMethod).map(([method, amount]) => [
        method,
        money(amount),
      ]),
    ),
  };
}
