import { mutation } from '../common/mutation-receipt';
import { isReplay } from '../common/mutation-context';
import { createHash, randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  Optional,
} from '@nestjs/common';
import { recordSaleActivity } from '../activity/record-activity';
import { joinCashShift } from '../cash-shifts/shift-lock';
import { PUBLIC_USER_SELECT } from '../common/constants/prisma-selects';
import type { Prisma } from '../generated/prisma/client';
import { SalesOrderStatus } from '../generated/prisma/enums';
import { InventoryDomainService } from '../inventory/inventory-domain.service';
import { PrismaService } from '../prisma/prisma.service';
import { releasePromoCode } from '../promo-codes/release-promo-code';
import { StatisticsService } from '../statistics/statistics.service';
import { EventsService } from '../events/events.service';
import { WebhooksService } from '../webhooks/webhooks.service';
import { CreateSalesOrderDto } from './dto/create-sales-order.dto';
import { CreateSalesRefundDto } from './dto/create-sales-refund.dto';
import { SalesOrderQueryDto } from './dto/sales-order-query.dto';
import { SalesOrderReportQueryDto } from './dto/sales-order-report-query.dto';
import { UpdateDraftItemsDto } from './dto/update-draft-items.dto';
import { UpdateSalesOrderDto } from './dto/update-sales-order.dto';
import { rebalanceDraftPayments } from './draft-payments';
import { lockSalesOrder } from './lock-sales-order';
import { reverseSalePoints } from './sale-points';
import { planSalesRefund } from './sales-refund-plan';
import {
  orderDetailInclude,
  saleInclude,
  type SaleWithItems,
} from './sale-selects';
import { issueRefundGiftCard, resolveOrderGiftCard } from './sale-gift-cards';
import { expandBundleStockItems } from './sale-stock';
import { insertSale, findSubmittedSale } from './create-sale';
import { SaleQueries } from './sale-queries';
import { SaleFulfillment } from './sale-fulfillment';
import { editSaleDraft } from './edit-sale-draft';

@Injectable()
export class SalesOrdersService {
  private readonly queries: SaleQueries;
  private readonly fulfillment: SaleFulfillment;

  constructor(
    private readonly prisma: PrismaService,
    private readonly inventoryDomainService: InventoryDomainService,
    private readonly statisticsService: StatisticsService,
    @Optional() webhooksService?: WebhooksService,
    @Optional() private readonly eventsService?: EventsService,
  ) {
    this.queries = new SaleQueries(prisma);
    this.fulfillment = new SaleFulfillment(
      inventoryDomainService,
      statisticsService,
      webhooksService,
    );
  }

  create(dto: CreateSalesOrderDto, userId: string) {
    if (!dto.items?.length) {
      throw new BadRequestException('Sales order requires at least one item');
    }

    for (const item of dto.items) {
      if (!item.quantity || item.quantity <= 0) {
        throw new BadRequestException(
          'Item quantity must be greater than zero',
        );
      }
    }

    const requestHash = dto.idempotencyKey
      ? createHash('sha256').update(JSON.stringify(dto)).digest('hex')
      : undefined;

    return mutation(this.prisma, async (tx) => {
      if (dto.idempotencyKey) {
        const original = await findSubmittedSale(
          tx,
          dto.storeId,
          dto.idempotencyKey,
          userId,
          requestHash,
        );
        if (original) return { salesOrder: original, isNew: false };
      }

      const { salesOrder, status, completion } = await insertSale(
        tx,
        dto,
        userId,
        requestHash,
      );
      if (completion) {
        await this.fulfillment.completeSale(
          tx,
          completion,
          userId,
          `Sales order ${dto.orderNumber}`,
        );
      }
      await recordSaleActivity(
        tx,
        status === SalesOrderStatus.COMPLETED
          ? 'SALE_COMPLETED'
          : 'SALE_CREATED',
        userId,
        salesOrder,
        salesOrder.createdAt,
      );
      return { salesOrder, isNew: true };
    }).then(({ salesOrder, isNew }) => {
      if (
        !isReplay() &&
        isNew &&
        salesOrder.status === SalesOrderStatus.COMPLETED
      ) {
        this.emitSaleCompleted(dto.storeId, dto.branchId, salesOrder);
      }
      return salesOrder;
    });
  }

  private emitSaleCompleted(
    storeId: string,
    branchId: string,
    sale: Pick<SaleWithItems, 'id' | 'orderNumber' | 'totalAmount'>,
  ) {
    this.eventsService?.emit(storeId, 'SALE_COMPLETED', {
      orderId: sale.id,
      orderNumber: sale.orderNumber,
      branchId,
      totalAmount: sale.totalAmount,
    });
  }

  findAll(query?: SalesOrderQueryDto) {
    return this.queries.findAll(query);
  }

  report(query: SalesOrderReportQueryDto) {
    return this.queries.report(query);
  }

  summarize(storeId?: string) {
    return this.queries.summarize(storeId);
  }

  findOne(id: string) {
    return this.queries.findOne(id);
  }

  findPublicReceipt(token: string) {
    return this.queries.findPublicReceipt(token);
  }

  streamReportCsv(query: SalesOrderReportQueryDto, includeCustomer = false) {
    return this.queries.streamReportCsv(query, includeCustomer);
  }

  refund(id: string, dto: CreateSalesRefundDto, actorId: string) {
    return mutation(this.prisma, async (tx) => {
      await lockSalesOrder(tx, id);
      const order = await tx.salesOrder.findUniqueOrThrow({
        where: { id },
        include: { items: true },
      });
      const prior = await tx.salesRefund.findUnique({
        where: { id: dto.refundId },
        include: { items: true },
      });
      if (prior) {
        const requested = new Map(
          dto.items.map((item) => [item.salesOrderItemId, item.quantity]),
        );
        const sameItems =
          prior.items.length === dto.items.length &&
          prior.items.every(
            (item) =>
              item.salesOrderItemId &&
              requested.get(item.salesOrderItemId) === item.quantity,
          );
        if (prior.salesOrderId !== id || !sameItems)
          this.throwRefundReferenceConflict();
        return tx.salesOrder.findUniqueOrThrow({
          where: { id },
          include: orderDetailInclude,
        });
      }
      if (order.status !== SalesOrderStatus.COMPLETED)
        throw new ConflictException({
          code: 'REFUND_QUANTITY_UNAVAILABLE',
          message: 'Only completed sales can be refunded',
        });

      return this.recordRefund(
        tx,
        order,
        actorId,
        dto.refundId,
        dto.items,
        undefined,
        dto.refundToGiftCard ? { giftCardCode: dto.giftCardCode } : undefined,
      );
    });
  }

  private throwRefundReferenceConflict(): never {
    throw new ConflictException({
      code: 'REFUND_REFERENCE_REUSED',
      message: 'This refund reference already belongs to a different refund.',
    });
  }

  private async recordRefund(
    tx: Prisma.TransactionClient,
    order: SaleWithItems,
    actorId: string,
    refundId: string,
    requested?: CreateSalesRefundDto['items'],
    customerId?: string,
    storeCredit?: { giftCardCode?: string },
  ) {
    const refund = planSalesRefund(order.items, order, requested);
    const createdAt = await joinCashShift(tx, order.branchId);
    const claim = await tx.salesRefund.createMany({
      data: {
        id: refundId,
        salesOrderId: order.id,
        orderNumber: order.orderNumber,
        branchId: order.branchId,
        userId: actorId,
        amount: refund.amount,
        toGiftCard: Boolean(storeCredit),
        createdAt,
      },
      skipDuplicates: true,
    });
    if (!claim.count) this.throwRefundReferenceConflict();
    await tx.salesRefundLine.createMany({
      data: refund.items.map((item) => ({ ...item, salesRefundId: refundId })),
    });
    const refundStockItems = await expandBundleStockItems(tx, refund.items);
    await this.inventoryDomainService.restoreStockBatch(
      tx,
      refundStockItems,
      order.branchId,
      order.id,
      actorId,
      `Refund for sales order ${order.orderNumber}`,
      refundId,
    );

    await reverseSalePoints(tx, order, refund.keptShare);

    await this.statisticsService.syncMetrics(tx, {
      storeId: order.storeId,
      revenue: -Number(refund.amount),
      orderCount: refund.closesOrder ? -1 : 0,
      unitsSold: -refund.units,
      productReturnCount: refund.units,
      date: createdAt,
    });

    let issuedGiftCardCode: string | undefined;
    if (storeCredit) {
      issuedGiftCardCode = await issueRefundGiftCard(
        tx,
        order,
        refundId,
        refund.amount,
        storeCredit.giftCardCode,
      );
    }

    const updatedOrder = await tx.salesOrder.update({
      where: { id: order.id },
      data: {
        customerId,
        status: refund.closesOrder
          ? SalesOrderStatus.REFUNDED
          : SalesOrderStatus.COMPLETED,
        refundedAmount: { increment: refund.amount },
        items: {
          update: refund.items.map(({ salesOrderItemId, quantity }) => ({
            where: { id: salesOrderItemId },
            data: { refundedQuantity: { increment: quantity } },
          })),
        },
      },
      include: orderDetailInclude,
    });
    return issuedGiftCardCode
      ? { ...updatedOrder, issuedGiftCardCode }
      : updatedOrder;
  }

  updateDraftItems(
    id: string,
    dto: UpdateDraftItemsDto,
    actorId: string,
    actorRole: string,
  ) {
    return this.prisma.$transaction((tx) =>
      editSaleDraft(tx, id, dto, actorId, actorRole),
    );
  }

  async update(
    id: string,
    { giftCardCode, ...dto }: UpdateSalesOrderDto,
    actorId: string,
  ) {
    const { updated, completed } = await this.prisma.$transaction(
      async (tx) => {
        await lockSalesOrder(tx, id);
        const existing = await tx.salesOrder.findUniqueOrThrow({
          where: { id },
          include: saleInclude,
        });

        let completedAt: Date | undefined;
        let cancelledAt: Date | undefined;

        const giftCardId = await resolveOrderGiftCard(
          tx,
          existing,
          giftCardCode,
        );
        const statusChanged = !!dto.status && dto.status !== existing.status;
        if (statusChanged) {
          // Enforce valid state transitions
          if (
            existing.status === SalesOrderStatus.DRAFT &&
            dto.status === SalesOrderStatus.COMPLETED
          ) {
            if (!existing.items.length) {
              throw new BadRequestException(
                'Sales order requires at least one item',
              );
            }
            completedAt = await joinCashShift(tx, existing.branchId);
            await this.fulfillment.completeSale(
              tx,
              {
                ...existing,
                customerId: dto.customerId ?? existing.customerId,
                giftCardId,
                completedAt,
                // Drafts edited by older versions may have payments that no
                // longer add up to the total.
                payments: await rebalanceDraftPayments(
                  tx,
                  existing,
                  existing.totalAmount,
                ),
              },
              actorId,
              `Approved sales order ${existing.orderNumber}`,
            );
          } else if (
            existing.status === SalesOrderStatus.COMPLETED &&
            dto.status === SalesOrderStatus.REFUNDED
          ) {
            return {
              updated: await this.recordRefund(
                tx,
                existing,
                actorId,
                randomUUID(),
                undefined,
                dto.customerId,
              ),
              completed: false,
            };
          } else if (
            existing.status === SalesOrderStatus.COMPLETED &&
            dto.status === SalesOrderStatus.CANCELLED
          ) {
            cancelledAt = await joinCashShift(tx, existing.branchId);
            await this.fulfillment.reverseRemainingSale(
              tx,
              existing,
              actorId,
              `CANCELLED sales order ${existing.orderNumber}`,
              cancelledAt,
            );
          } else if (
            existing.status === SalesOrderStatus.DRAFT &&
            dto.status === SalesOrderStatus.CANCELLED
          ) {
            // No stock moved yet, but the draft may hold a promo use and points.
            cancelledAt = new Date();
            await releasePromoCode(tx, existing.promoCodeId);
            await reverseSalePoints(tx, existing);
          } else {
            throw new BadRequestException(
              `Invalid status transition from ${existing.status} to ${dto.status}`,
            );
          }
        }

        const updated = await tx.salesOrder.update({
          where: { id },
          data: { ...dto, giftCardId, completedAt, cancelledAt },
          include: saleInclude,
        });
        if (statusChanged) {
          await recordSaleActivity(
            tx,
            dto.status === SalesOrderStatus.COMPLETED
              ? 'SALE_COMPLETED'
              : 'SALE_CANCELLED',
            actorId,
            updated,
            updated.updatedAt,
          );
        } else if (dto.customerId && dto.customerId !== existing.customerId) {
          await recordSaleActivity(
            tx,
            'SALE_EDITED',
            actorId,
            updated,
            updated.updatedAt,
          );
        }
        return {
          updated,
          completed:
            existing.status === SalesOrderStatus.DRAFT &&
            dto.status === SalesOrderStatus.COMPLETED,
        };
      },
    );
    if (completed) {
      this.emitSaleCompleted(updated.storeId, updated.branchId, updated);
    }
    return updated;
  }

  remove(id: string, actorId: string) {
    return this.prisma.$transaction(async (tx) => {
      await lockSalesOrder(tx, id);
      const existing = await tx.salesOrder.findUniqueOrThrow({
        where: { id },
        include: { items: true },
      });

      if (existing.status === SalesOrderStatus.COMPLETED) {
        const deletedAt = await joinCashShift(tx, existing.branchId);
        await this.fulfillment.reverseRemainingSale(
          tx,
          existing,
          actorId,
          `Deleted sales order ${existing.orderNumber}`,
          deletedAt,
        );
      } else if (existing.status === SalesOrderStatus.DRAFT) {
        await releasePromoCode(tx, existing.promoCodeId);
        await reverseSalePoints(tx, existing);
      }

      const deleted = await tx.salesOrder.delete({
        where: { id },
        include: {
          items: true,
          customer: true,
          branch: true,
          user: { select: PUBLIC_USER_SELECT },
        },
      });
      await recordSaleActivity(
        tx,
        'SALE_DELETED',
        actorId,
        deleted,
        new Date(),
      );
      return deleted;
    });
  }
}
