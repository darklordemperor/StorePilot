import { Decimal } from '@prisma/client/runtime/client';
import { PrismaService } from '../prisma/prisma.service';
import { SalesOrderStatus } from '../generated/prisma/enums';

export async function inventoryValuation(
  db: PrismaService,
  storeId?: string,
  rawDays = 30,
) {
  return mapInventoryValuation(
    await readInventoryValuation(db, storeId, rawDays),
  );
}

async function readInventoryValuation(
  db: PrismaService,
  storeId?: string,
  rawDays = 30,
) {
  const deadStockDays = Math.min(
    365,
    Math.max(1, Number.isFinite(rawDays) ? Math.floor(rawDays) : 30),
  );
  const cutoff = new Date(Date.now() - deadStockDays * 86_400_000);
  const [stocks, recentSales] = await Promise.all([
    db.inventoryStock.findMany({
      where: {
        branch: {
          archivedAt: null,
          ...(storeId ? { storeId } : {}),
        },
        product: { archivedAt: null },
      },
      include: {
        product: {
          select: {
            id: true,
            name: true,
            sku: true,
            cost: true,
            price: true,
          },
        },
      },
    }),
    db.salesOrderItem.findMany({
      where: {
        salesOrder: {
          status: SalesOrderStatus.COMPLETED,
          createdAt: { gte: cutoff },
          ...(storeId ? { storeId } : {}),
        },
      },
      select: { productId: true, quantity: true },
    }),
  ]);
  return { stocks, recentSales, deadStockDays };
}

function mapInventoryValuation({
  stocks,
  recentSales,
  deadStockDays,
}: Awaited<ReturnType<typeof readInventoryValuation>>) {
  const soldSet = new Set(
    recentSales.filter((s) => s.quantity > 0).map((s) => s.productId),
  );
  const byProduct = new Map<
    string,
    {
      productId: string;
      sku: string;
      name: string;
      quantity: number;
      unitCost: number;
      unitPrice: number;
    }
  >();
  for (const row of stocks) {
    const existing = byProduct.get(row.productId);
    if (existing) {
      existing.quantity += row.quantity;
    } else {
      byProduct.set(row.productId, {
        productId: row.productId,
        sku: row.product.sku,
        name: row.product.name,
        quantity: row.quantity,
        unitCost: Number(row.product.cost ?? 0),
        unitPrice: Number(row.product.price ?? 0),
      });
    }
  }

  const round2 = (n: number) => Math.round(n * 100) / 100;
  const items = Array.from(byProduct.values())
    .map((item) => {
      const costValue = round2(item.quantity * item.unitCost);
      const retailValue = round2(item.quantity * item.unitPrice);
      const isDeadStock = item.quantity > 0 && !soldSet.has(item.productId);
      return {
        ...item,
        costValue,
        retailValue,
        potentialMargin: round2(retailValue - costValue),
        isDeadStock,
      };
    })
    .sort((a, b) => b.costValue - a.costValue);

  const deadStock = items.filter((item) => item.isDeadStock);
  const sum = (field: 'costValue' | 'retailValue', rows = items) =>
    rows
      .reduce((total, item) => total.add(item[field]), new Decimal(0))
      .toDecimalPlaces(2)
      .toNumber();
  return {
    deadStockDays,
    totalUnits: items.reduce((sum, i) => sum + i.quantity, 0),
    totalCostValue: sum('costValue'),
    totalRetailValue: sum('retailValue'),
    deadStockCount: deadStock.length,
    deadStockCostValue: sum('costValue', deadStock),
    items,
  };
}
