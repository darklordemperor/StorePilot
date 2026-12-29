import { BadRequestException } from '@nestjs/common';
import { Decimal } from '@prisma/client/runtime/client';
import type { Prisma } from '../generated/prisma/client';
import { PaymentMethod, PointEntryType } from '../generated/prisma/enums';
import type { InventoryDomainService } from '../inventory/inventory-domain.service';
import type { StatisticsService } from '../statistics/statistics.service';
import type { WebhooksService } from '../webhooks/webhooks.service';
import { reverseSalePoints } from './sale-points';
import { remainingSaleItems } from './sales-refund-plan';
import type { SaleWithItems } from './sale-selects';
import {
  redeemGiftCardForOrder,
  refundGiftCardRedemptions,
} from './sale-gift-cards';
import { expandBundleStockItems } from './sale-stock';

type CompletedSale = Pick<
  SaleWithItems,
  'id' | 'orderNumber' | 'storeId' | 'branchId' | 'paymentMethod'
> & {
  customerId?: string | null;
  giftCardId?: string | null;
  totalAmount: Decimal | number;
  completedAt: Date;
  items: { productId: string; quantity: number }[];
  payments: { method: PaymentMethod; amount: Decimal | number }[];
};

async function earnPoints(
  tx: Prisma.TransactionClient,
  sale: CompletedSale,
  total: Decimal,
) {
  const { pointsEarnAmount } = await tx.store.findUniqueOrThrow({
    where: { id: sale.storeId },
    select: { pointsEarnAmount: true },
  });
  if (!sale.customerId || pointsEarnAmount.lte(0)) return;
  const points = total.div(pointsEarnAmount).floor().toNumber();
  if (points <= 0) return;
  await tx.customerPointEntry.create({
    data: {
      customerId: sale.customerId,
      salesOrderId: sale.id,
      type: PointEntryType.EARN,
      points,
      note: `Earned from ${sale.orderNumber}`,
    },
  });
}

export class SaleFulfillment {
  constructor(
    private readonly inventoryDomainService: InventoryDomainService,
    private readonly statisticsService: StatisticsService,
    private readonly webhooksService?: WebhooksService,
  ) {}

  /** Everything that happens once a sale is final, for new sales and approved drafts. */
  async completeSale(
    tx: Prisma.TransactionClient,
    sale: CompletedSale,
    actorId: string,
    stockNote: string,
  ) {
    const stockItems = await expandBundleStockItems(tx, sale.items);
    await this.inventoryDomainService.deductStockBatch(
      tx,
      stockItems,
      sale.branchId,
      sale.id,
      actorId,
      stockNote,
    );

    const total = new Decimal(sale.totalAmount);
    const totalUnits = sale.items.reduce((sum, item) => sum + item.quantity, 0);
    await this.statisticsService.syncMetrics(tx, {
      storeId: sale.storeId,
      revenue: total.toNumber(),
      orderCount: 1,
      unitsSold: totalUnits,
      productBuyCount: totalUnits,
      customerCount: sale.customerId ? 1 : 0,
      date: sale.completedAt,
    });

    if (sale.customerId) await earnPoints(tx, sale, total);

    const giftCardTender = sale.payments
      .filter((payment) => payment.method === PaymentMethod.GIFT_CARD)
      .reduce((sum, payment) => sum.plus(payment.amount), new Decimal(0));
    const giftCardAmount = sale.payments.length
      ? Decimal.min(giftCardTender, total)
      : sale.paymentMethod === PaymentMethod.GIFT_CARD
        ? total
        : new Decimal(0);
    if (giftCardAmount.gt(0)) {
      if (!sale.giftCardId) {
        throw new BadRequestException({
          code: 'GIFT_CARD_REQUIRED',
          message: 'Enter the gift card code that pays for this sale',
        });
      }
      await redeemGiftCardForOrder(
        tx,
        sale.giftCardId,
        giftCardAmount,
        sale.id,
        sale.orderNumber,
      );
    }

    await this.webhooksService?.dispatch(
      sale.storeId,
      'SALE_COMPLETED',
      {
        orderId: sale.id,
        orderNumber: sale.orderNumber,
        branchId: sale.branchId,
        totalAmount: total.toString(),
      },
      tx,
    );
  }

  async reverseRemainingSale(
    tx: Prisma.TransactionClient,
    order: SaleWithItems,
    actorId: string,
    note: string,
    date: Date,
  ) {
    const items = remainingSaleItems(order.items);
    const stockItems = await expandBundleStockItems(tx, items);
    await this.inventoryDomainService.restoreStockBatch(
      tx,
      stockItems,
      order.branchId,
      order.id,
      actorId,
      note,
    );
    const units = items.reduce((sum, item) => sum + item.quantity, 0);
    const unrefunded = new Decimal(order.totalAmount).minus(
      order.refundedAmount,
    );
    await this.statisticsService.syncMetrics(tx, {
      storeId: order.storeId,
      revenue: -Number(unrefunded),
      orderCount: -1,
      unitsSold: -units,
      productReturnCount: units,
      date,
    });
    await reverseSalePoints(tx, order);
    await refundGiftCardRedemptions(
      tx,
      order.id,
      order.orderNumber,
      unrefunded,
    );
  }
}
