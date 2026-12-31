import { mutation } from '../common/mutation-receipt';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { recordPurchaseActivity } from '../activity/record-activity';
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
import { purchaseDetailInclude, purchaseListQuery } from './purchase-queries';
import { purchaseTotals } from './purchase-totals';
import { generateLowStockOrders } from './generate-low-stock-orders';
import { receiveDelivery } from './receive-delivery';
import { supplierScorecard } from './supplier-scorecard';

@Injectable()
export class PurchaseOrdersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly inventory: InventoryDomainService,
  ) {}

  async findAll(query: PurchaseOrderQueryDto) {
    const orders = await this.prisma.purchaseOrder.findMany(
      purchaseListQuery(query),
    );
    return orders.map(({ items, ...order }) => ({
      ...order,
      ...purchaseTotals(items, order.status),
    }));
  }

  async findOne(id: string, tx: TransactionClient = this.prisma) {
    const order = await tx.purchaseOrder.findUniqueOrThrow({
      where: { id },
      include: purchaseDetailInclude,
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
        include: purchaseDetailInclude,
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
    return mutation(this.prisma, async (tx) => {
      const received = await receiveDelivery(
        tx,
        this.inventory,
        id,
        dto,
        actorId,
      );
      // A matching receipt is a replay. Read the current order under the same lock.
      return received ?? this.findOne(id, tx);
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
        include: purchaseDetailInclude,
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

  generateLowStockOrders(dto: GenerateLowStockPosDto, actorId: string) {
    return generateLowStockOrders(this.prisma, dto, actorId);
  }

  supplierScorecard(storeId?: string) {
    return supplierScorecard(this.prisma, storeId);
  }
}
