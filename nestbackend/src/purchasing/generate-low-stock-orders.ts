import type { Prisma } from '../generated/prisma/client';
import { BadRequestException } from '@nestjs/common';
import { recordPurchaseActivity } from '../activity/record-activity';
import { PrismaService } from '../prisma/prisma.service';
import { GenerateLowStockPosDto } from './dto/purchase-order.dto';
import { purchaseSummaryInclude } from './purchase-queries';
import { purchaseTotals } from './purchase-totals';

async function activeBranch(tx: Prisma.TransactionClient, branchId: string) {
  const branch = await tx.branch.findFirst({
    where: { id: branchId, archivedAt: null },
    select: { id: true, name: true, storeId: true },
  });
  if (!branch) {
    throw new BadRequestException('Choose a non-archived branch');
  }
  return branch;
}

export async function generateLowStockOrders(
  prisma: PrismaService,
  dto: GenerateLowStockPosDto,
  actorId: string,
) {
  return prisma.$transaction(async (tx) => {
    const branch = await activeBranch(tx, dto.branchId);

    const [stocks, rules] = await Promise.all([
      tx.inventoryStock.findMany({
        where: {
          branchId: branch.id,
          product: { archivedAt: null, isActive: true },
        },
        include: {
          product: {
            select: {
              id: true,
              cost: true,
              preferredSupplierId: true,
            },
          },
        },
      }),
      tx.inventoryReorderRule.findMany({
        where: { branchId: branch.id },
        select: { productId: true, minimum: true, target: true },
      }),
    ]);

    const ruleByProduct = new Map(rules.map((r) => [r.productId, r]));
    const grouped = new Map<
      string,
      Array<{ productId: string; quantity: number; unitCost: number }>
    >();
    let skippedCount = 0;

    for (const stock of stocks) {
      const rule = ruleByProduct.get(stock.productId);
      const minimum = rule?.minimum ?? 10;
      if (stock.quantity > minimum) continue;
      const target = rule?.target ?? Math.max(minimum * 2, 20);
      const needed = Math.max(1, target - stock.quantity);
      const supplierId =
        stock.product.preferredSupplierId ?? dto.fallbackSupplierId;
      if (!supplierId) {
        skippedCount += 1;
        continue;
      }
      const list = grouped.get(supplierId) ?? [];
      list.push({
        productId: stock.productId,
        quantity: needed,
        unitCost: Number(stock.product.cost ?? 0),
      });
      grouped.set(supplierId, list);
    }

    const orders: Array<Record<string, unknown>> = [];
    let idx = 1;
    const stamp = Date.now().toString().slice(-6);
    for (const [supplierId, items] of grouped.entries()) {
      const supplier = await tx.supplier.findFirst({
        where: { id: supplierId, storeId: branch.storeId, archivedAt: null },
        select: { id: true, name: true },
      });
      if (!supplier) {
        skippedCount += items.length;
        continue;
      }
      const created = await tx.purchaseOrder.create({
        data: {
          orderNumber: `PO-AUTO-${stamp}-${idx++}`,
          branchId: branch.id,
          supplierId: supplier.id,
          orderedById: actorId,
          items: { create: items },
        },
        include: purchaseSummaryInclude,
      });
      const totals = purchaseTotals(created.items, created.status);
      await recordPurchaseActivity(tx, 'PURCHASE_ORDERED', actorId, {
        id: created.id,
        orderNumber: created.orderNumber,
        branchId: branch.id,
        amount: totals.totalAmount,
      });
      const { items: createdItems, ...summary } = created;
      orders.push({
        ...summary,
        ...purchaseTotals(createdItems, created.status),
      });
    }

    return { createdCount: orders.length, skippedCount, orders };
  });
}
