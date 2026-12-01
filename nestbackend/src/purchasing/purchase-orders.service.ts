import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Decimal } from '@prisma/client/runtime/client';
import type { Prisma } from '../generated/prisma/client';
import { PurchaseOrderStatus } from '../generated/prisma/enums';
import {
  InventoryDomainService,
  type TransactionClient,
} from '../inventory/inventory-domain.service';
import { PrismaService } from '../prisma/prisma.service';
import {
  CreatePurchaseOrderDto,
  PurchaseOrderQueryDto,
  ReceivePurchaseOrderDto,
} from './dto/purchase-order.dto';

const summaryIncludes = {
  branch: { select: { id: true, name: true, storeId: true } },
  supplier: { select: { id: true, name: true } },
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
) {
  return {
    remainingQuantity: items.reduce(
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
      ...purchaseTotals(items),
    }));
  }

  async findOne(id: string, tx: TransactionClient = this.prisma) {
    const order = await tx.purchaseOrder.findUniqueOrThrow({
      where: { id },
      include: detailIncludes,
    });
    return { ...order, ...purchaseTotals(order.items) };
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
        where: { id: supplierId, storeId: branch.storeId },
        select: { id: true },
      });
      if (!supplier)
        throw new BadRequestException(
          'Choose a supplier from the branch store',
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
      return { ...order, ...purchaseTotals(order.items) };
    });
  }

  receive(id: string, dto: ReceivePurchaseOrderDto, actorId: string) {
    const { receiptId, items } = dto;
    return this.prisma.$transaction(async (tx) => {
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
      return { ...updated, ...purchaseTotals(updated.items) };
    });
  }
}
