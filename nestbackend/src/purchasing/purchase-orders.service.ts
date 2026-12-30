import { mutation } from '../common/mutation-receipt';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Decimal } from '@prisma/client/runtime/client';
import { recordPurchaseActivity } from '../activity/record-activity';
import type { Prisma } from '../generated/prisma/client';
import { PurchaseOrderStatus } from '../generated/prisma/enums';
import {
  InventoryDomainService,
  type TransactionClient,
} from '../inventory/inventory-domain.service';
import { PrismaService } from '../prisma/prisma.service';
import {
  CancelPurchaseOrderDto,
  CreatePurchaseOrderDto,
  GenerateLowStockPosDto,
  PurchaseOrderQueryDto,
  ReceivePurchaseOrderDto,
} from './dto/purchase-order.dto';

const summaryIncludes = {
  branch: { select: { id: true, name: true, storeId: true } },
  supplier: { select: { id: true, name: true, leadTimeDays: true } },
  items: { select: { quantity: true, receivedQuantity: true, unitCost: true } },
} satisfies Prisma.PurchaseOrderInclude;

const detailIncludes = {
  ...summaryIncludes,
  items: {
    orderBy: [{ product: { name: 'asc' } }, { productId: 'asc' }],
    include: { product: { select: { id: true, name: true, sku: true } } },
  },
  receipts: {
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    include: { items: { orderBy: { productId: 'asc' } } },
  },
} satisfies Prisma.PurchaseOrderInclude;

const PurchaseTotal = Decimal.clone({ precision: 30 });

function purchaseTotals(
  items: Array<{
    quantity: number;
    receivedQuantity: number;
    unitCost: Decimal;
  }>,
  status?: PurchaseOrderStatus,
) {
  return {
    remainingQuantity:
      status === PurchaseOrderStatus.CANCELLED
        ? 0
        : items.reduce(
            (total, item) => total + item.quantity - item.receivedQuantity,
            0,
          ),
    totalAmount: items
      .reduce(
        (total, item) =>
          total.plus(new PurchaseTotal(item.unitCost).times(item.quantity)),
        new PurchaseTotal(0),
      )
      .toFixed(2),
  };
}

@Injectable()
export class PurchaseOrdersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly inventory: InventoryDomainService,
  ) {}

  async findAll(query: PurchaseOrderQueryDto) {
    const search = query.search?.trim();
    const status =
      query.view === 'awaiting'
        ? {
            in: [
              PurchaseOrderStatus.ORDERED,
              PurchaseOrderStatus.PARTIALLY_RECEIVED,
            ],
          }
        : query.view === 'received'
          ? PurchaseOrderStatus.RECEIVED
          : query.view === 'cancelled'
            ? PurchaseOrderStatus.CANCELLED
            : undefined;
    const orders = await this.prisma.purchaseOrder.findMany({
      where: {
        branchId: query.branchId,
        supplier: query.storeId ? { storeId: query.storeId } : undefined,
        status,
        OR: search
          ? [
              { orderNumber: { contains: search, mode: 'insensitive' } },
              { supplier: { name: { contains: search, mode: 'insensitive' } } },
            ]
          : undefined,
      },
      skip:
        query.offset ??
        (query.page && query.limit
          ? (query.page - 1) * query.limit
          : undefined),
      take: query.limit,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      include: summaryIncludes,
    });
    return orders.map(({ items, ...order }) => ({
      ...order,
      ...purchaseTotals(items, order.status),
    }));
  }

  async findOne(id: string, tx: TransactionClient = this.prisma) {
    const order = await tx.purchaseOrder.findUniqueOrThrow({
      where: { id },
      include: detailIncludes,
    });
    return { ...order, ...purchaseTotals(order.items, order.status) };
  }

  create(dto: CreatePurchaseOrderDto, actorId: string) {
    const { branchId, supplierId, items, orderNumber } = dto;
    return this.prisma.$transaction(async (tx) => {
      const [branch] = await tx.$queryRaw<Array<{ storeId: string }>>`
        SELECT "storeId" FROM "Branch" WHERE "id" = ${branchId} AND "archivedAt" IS NULL FOR SHARE
      `;
      if (!branch)
        throw new BadRequestException('Choose a non-archived branch');

      const supplier = await tx.supplier.findFirst({
        where: { id: supplierId, storeId: branch.storeId, archivedAt: null },
        select: { id: true },
      });
      if (!supplier)
        throw new BadRequestException(
          'Choose an active supplier from the branch store',
        );

      const productIds = items.map((item) => item.productId);
      const products = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT "id" FROM "Product"
        WHERE "id" = ANY(${productIds}::text[]) AND "storeId" = ${branch.storeId}
          AND "archivedAt" IS NULL AND "isActive" ORDER BY "id" FOR SHARE
      `;
      if (products.length !== items.length)
        throw new BadRequestException(
          'Choose active products from the branch store',
        );

      const order = await tx.purchaseOrder.create({
        data: {
          orderNumber,
          branchId,
          supplierId,
          orderedById: actorId,
          items: { createMany: { data: items } },
        },
        include: detailIncludes,
      });
      const totals = purchaseTotals(order.items, order.status);
      await recordPurchaseActivity(tx, 'PURCHASE_ORDERED', actorId, {
        id: order.id,
        orderNumber: order.orderNumber,
        branchId: order.branchId,
        amount: totals.totalAmount,
      });
      return { ...order, ...totals };
    });
  }

  receive(id: string, dto: ReceivePurchaseOrderDto, actorId: string) {
    const { receiptId, items } = dto;
    return mutation(this.prisma, async (tx) => {
      // Serialize changes against the outstanding quantities of this order.
      const locked = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT "id" FROM "PurchaseOrder" WHERE "id" = ${id} FOR UPDATE
      `;
      if (!locked.length)
        throw new NotFoundException('Purchase order not found');

      const prior = await tx.purchaseReceipt.findUnique({
        where: { id: receiptId },
        include: { items: true },
      });
      if (prior) {
        const requested = new Map(
          items.map((item) => [item.productId, item.quantity]),
        );
        if (
          prior.purchaseOrderId !== id ||
          prior.items.length !== items.length ||
          prior.items.some(
            (item) => requested.get(item.productId) !== item.quantity,
          )
        ) {
          throw new ConflictException(
            'This receipt reference belongs to a different delivery',
          );
        }
        return this.findOne(id, tx);
      }

      const order = await tx.purchaseOrder.findUniqueOrThrow({
        where: { id },
        include: { items: true },
      });
      if (order.status === PurchaseOrderStatus.RECEIVED)
        throw new ConflictException(
          'This purchase order has already been received',
        );
      if (order.status === PurchaseOrderStatus.CANCELLED)
        throw new ConflictException('This purchase order has been cancelled');
      const remainingByProduct = new Map(
        order.items.map((item) => [
          item.productId,
          item.quantity - item.receivedQuantity,
        ]),
      );
      for (const item of items) {
        const remaining = remainingByProduct.get(item.productId) ?? 0;
        if (item.quantity > remaining) {
          throw new BadRequestException(
            'Delivery quantities must be within the remaining quantities on the order',
          );
        }
        remainingByProduct.set(item.productId, remaining - item.quantity);
      }

      const claim = await tx.purchaseReceipt.createMany({
        data: { id: receiptId, purchaseOrderId: id, receivedById: actorId },
        skipDuplicates: true,
      });
      if (!claim.count)
        throw new ConflictException(
          'This receipt reference belongs to a different delivery',
        );
      await tx.purchaseReceiptLine.createMany({
        data: items.map((item) => ({ ...item, purchaseReceiptId: receiptId })),
      });
      await this.updateWeightedAverageCosts(tx, order.items, items);
      await this.inventory.receivePurchaseStock(
        tx,
        { receiptId, branchId: order.branchId, items },
        actorId,
      );

      const hasOutstandingItems = [...remainingByProduct.values()].some(
        (remaining) => remaining > 0,
      );
      const updated = await tx.purchaseOrder.update({
        where: { id },
        data: {
          status: hasOutstandingItems
            ? PurchaseOrderStatus.PARTIALLY_RECEIVED
            : PurchaseOrderStatus.RECEIVED,
          items: {
            update: items.map(({ productId, quantity }) => ({
              where: {
                purchaseOrderId_productId: { purchaseOrderId: id, productId },
              },
              data: { receivedQuantity: { increment: quantity } },
            })),
          },
        },
        include: detailIncludes,
      });
      const totals = purchaseTotals(updated.items, updated.status);
      await recordPurchaseActivity(tx, 'PURCHASE_RECEIVED', actorId, {
        id: updated.id,
        orderNumber: updated.orderNumber,
        branchId: updated.branchId,
        relatedId: receiptId,
      });
      return { ...updated, ...totals };
    });
  }

  cancel(id: string, dto: CancelPurchaseOrderDto, actorId: string) {
    const reason = dto.reason?.trim() || null;
    return this.prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT "id" FROM "PurchaseOrder" WHERE "id" = ${id} FOR UPDATE
      `;
      if (!locked.length)
        throw new NotFoundException('Purchase order not found');

      const order = await tx.purchaseOrder.findUniqueOrThrow({
        where: { id },
        include: { items: true },
      });

      if (order.status === PurchaseOrderStatus.CANCELLED) {
        return this.findOne(id, tx);
      }
      if (order.status === PurchaseOrderStatus.RECEIVED) {
        throw new ConflictException(
          'This purchase order has already been received',
        );
      }

      const now = new Date();
      const hasReceivedUnits = order.items.some(
        (item) => item.receivedQuantity > 0,
      );

      const updated = await tx.purchaseOrder.update({
        where: { id },
        data: {
          status: hasReceivedUnits
            ? PurchaseOrderStatus.RECEIVED
            : PurchaseOrderStatus.CANCELLED,
          cancelledAt: now,
          cancelledById: actorId,
          cancelReason: reason,
          ...(hasReceivedUnits
            ? {
                items: {
                  update: order.items
                    .filter((item) => item.quantity > item.receivedQuantity)
                    .map((item) => ({
                      where: {
                        purchaseOrderId_productId: {
                          purchaseOrderId: id,
                          productId: item.productId,
                        },
                      },
                      data: { quantity: item.receivedQuantity },
                    })),
                },
              }
            : {}),
        },
        include: detailIncludes,
      });

      const totals = purchaseTotals(updated.items, updated.status);
      await recordPurchaseActivity(tx, 'PURCHASE_CANCELLED', actorId, {
        id: updated.id,
        orderNumber: updated.orderNumber,
        branchId: updated.branchId,
        amount: totals.totalAmount,
        note: reason,
      });
      return { ...updated, ...totals };
    });
  }

  private async updateWeightedAverageCosts(
    tx: TransactionClient,
    orderLines: Array<{ productId: string; unitCost: Decimal }>,
    receivedItems: Array<{ productId: string; quantity: number }>,
  ) {
    if (
      !tx.inventoryStock?.aggregate ||
      !tx.product?.findUnique ||
      !tx.product?.update
    ) {
      return;
    }
    const costByProduct = new Map(
      orderLines.map((line) => [
        line.productId,
        new PurchaseTotal(line.unitCost),
      ]),
    );
    for (const { productId, quantity } of receivedItems) {
      const unitCost = costByProduct.get(productId);
      if (!unitCost || quantity <= 0) continue;
      const [stockSum, product] = await Promise.all([
        tx.inventoryStock.aggregate({
          where: { productId },
          _sum: { quantity: true },
        }),
        tx.product.findUnique({
          where: { id: productId },
          select: { cost: true },
        }),
      ]);
      const currentOnHand = Math.max(stockSum._sum.quantity ?? 0, 0);
      const currentCost = new PurchaseTotal(product?.cost ?? 0);
      const nextCost =
        currentOnHand <= 0
          ? unitCost.toDecimalPlaces(2, Decimal.ROUND_HALF_UP)
          : currentCost
              .times(currentOnHand)
              .plus(unitCost.times(quantity))
              .dividedBy(currentOnHand + quantity)
              .toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
      await tx.product.update({
        where: { id: productId },
        data: { cost: nextCost.toFixed(2) },
      });
    }
  }

  async generateLowStockOrders(dto: GenerateLowStockPosDto, actorId: string) {
    return this.prisma.$transaction(async (tx) => {
      const branch = await tx.branch.findFirst({
        where: { id: dto.branchId, archivedAt: null },
        select: { id: true, name: true, storeId: true },
      });
      if (!branch) {
        throw new BadRequestException('Choose a non-archived branch');
      }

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
          include: summaryIncludes,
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

  async supplierScorecard(storeId?: string) {
    const orders = await this.prisma.purchaseOrder.findMany({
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

    const grouped = new Map<
      string,
      {
        supplierId: string;
        supplierName: string;
        leadTimeDays: number;
        orderCount: number;
        openOrders: number;
        cancelledOrders: number;
        totalSpend: number;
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
        totalSpend: 0,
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
        entry.totalSpend +=
          (order.status === PurchaseOrderStatus.CANCELLED
            ? item.receivedQuantity
            : item.quantity) * Number(item.unitCost);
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
        totalSpend: round2(row.totalSpend),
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
}
