import { unreviewedVariance } from '../cash-shifts/shift-totals';
import { findStockLevels, summarizeStock } from '../inventory/stock-levels';
import { PrismaService } from '../prisma/prisma.service';

export async function operationalAlerts(db: PrismaService, storeId?: string) {
  return mapOperationalAlerts(await readOperationalAlerts(db, storeId));
}

async function readOperationalAlerts(db: PrismaService, storeId?: string) {
  const branchScope = storeId
    ? { storeId, archivedAt: null }
    : { archivedAt: null };
  const [
    { items: lowStock },
    { lowCount },
    pendingTransfers,
    pendingCounts,
    varianceCount,
    varianceShifts,
  ] = await Promise.all([
    findStockLevels(db, { storeId, view: 'low', limit: 5 }),
    summarizeStock(db, { storeId }),
    db.stockTransfer.count({
      where: {
        status: 'REQUESTED',
        sourceBranch: branchScope,
      },
    }),
    db.stockCount.count({
      where: {
        status: { in: ['PENDING_REVIEW', 'RECOUNT_REQUIRED'] },
        branch: branchScope,
      },
    }),
    db.cashShift.count({
      where: { ...unreviewedVariance, branch: branchScope },
    }),
    db.cashShift.findMany({
      where: { ...unreviewedVariance, branch: branchScope },
      select: {
        id: true,
        variance: true,
        branch: { select: { name: true } },
      },
      orderBy: { closedAt: 'desc' },
      take: 3,
    }),
  ]);
  return {
    lowStock,
    lowCount,
    pendingTransfers,
    pendingCounts,
    varianceCount,
    varianceShifts,
  };
}

function mapOperationalAlerts({
  lowStock,
  lowCount,
  pendingTransfers,
  pendingCounts,
  varianceCount,
  varianceShifts,
}: Awaited<ReturnType<typeof readOperationalAlerts>>) {
  const items: Array<{
    type:
      | 'LOW_STOCK'
      | 'TRANSFER_PENDING'
      | 'STOCK_COUNT_REVIEW'
      | 'CASH_VARIANCE';
    severity: 'warning' | 'danger';
    title: string;
    detail: string;
    href: string;
    /** The parts of the text, for clients that show it in another language. */
    branch?: string;
    quantity?: number;
    variance?: number;
  }> = [];

  for (const row of lowStock) {
    items.push({
      type: 'LOW_STOCK',
      severity: row.quantity <= 0 ? 'danger' : 'warning',
      title: `${row.product} (${row.sku})`,
      detail: `${row.branch}: ${row.quantity} in stock`,
      branch: row.branch,
      quantity: row.quantity,
      href: '/dashboard/inventory',
    });
  }
  if (pendingTransfers > 0) {
    items.push({
      type: 'TRANSFER_PENDING',
      severity: 'warning',
      title: `${pendingTransfers} stock transfer(s) awaiting approval`,
      detail: 'Review requested branch transfers',
      quantity: pendingTransfers,
      href: '/dashboard/inventory',
    });
  }
  if (pendingCounts > 0) {
    items.push({
      type: 'STOCK_COUNT_REVIEW',
      severity: 'warning',
      title: `${pendingCounts} stock count(s) awaiting review`,
      detail: 'Reconcile or request recount',
      quantity: pendingCounts,
      href: '/dashboard/inventory/counts',
    });
  }
  for (const shift of varianceShifts) {
    items.push({
      type: 'CASH_VARIANCE',
      severity: 'danger',
      title: `Cash shift variance (${shift.branch.name})`,
      detail: `Variance: ${Number(shift.variance ?? 0).toFixed(2)}`,
      branch: shift.branch.name,
      variance: Number(shift.variance ?? 0),
      href: '/dashboard/cash-shifts?review=1',
    });
  }

  return {
    total: lowCount + pendingTransfers + pendingCounts + varianceCount,
    lowStockCount: lowCount,
    pendingTransfers,
    pendingStockCounts: pendingCounts,
    cashVarianceShifts: varianceCount,
    items,
  };
}
