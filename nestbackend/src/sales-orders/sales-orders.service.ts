import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { Decimal } from '@prisma/client/runtime/client';
import { recordSaleActivity } from '../activity/record-activity';
import { joinCashShift } from '../cash-shifts/shift-lock';
import {
  resolveStoreTimezone,
  zonedDayStart,
  zonedNextDayStart,
} from '../common/timezone';
import { PUBLIC_USER_SELECT } from '../common/constants/prisma-selects';
import { lockCustomerPoints } from '../customers/lock-customer-points';
import type { Prisma } from '../generated/prisma/client';
import {
  GiftCardTransactionType,
  PaymentMethod,
  PointEntryType,
  Role,
  SalesOrderStatus,
} from '../generated/prisma/enums';
import { lockGiftCard, lockGiftCardByCode } from '../gift-cards/lock-gift-card';
import { InventoryDomainService } from '../inventory/inventory-domain.service';
import {
  resolveCursorOption,
  resolvePaginationSkip,
} from '../common/dto/pagination-query.dto';
import { PrismaService } from '../prisma/prisma.service';
import { lockPromoCode } from '../promo-codes/lock-promo-code';
import { computePromoDiscount } from '../promo-codes/promo-codes.service';
import { releasePromoCode } from '../promo-codes/release-promo-code';
import { calculateSaleTotals, maxPointsFor, repriceDraft } from './sale-totals';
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
import { planSalesRefund, remainingSaleItems } from './sales-refund-plan';

const orderDetailInclude = {
  items: { include: { product: true } },
  payments: { orderBy: { createdAt: 'asc' } },
  promoCode: {
    select: { code: true, type: true, value: true, minOrderAmount: true },
  },
  customer: true,
  branch: true,
  store: { select: { name: true, timezone: true, currency: true } },
  user: { select: PUBLIC_USER_SELECT },
  stockMovements: true,
  refunds: {
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    include: { items: true, user: { select: PUBLIC_USER_SELECT } },
  },
} satisfies Prisma.SalesOrderInclude;

type SaleWithItems = Prisma.SalesOrderGetPayload<{ include: { items: true } }>;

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

@Injectable()
export class SalesOrdersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly inventoryDomainService: InventoryDomainService,
    private readonly statisticsService: StatisticsService,
    @Optional() private readonly webhooksService?: WebhooksService,
    @Optional() private readonly eventsService?: EventsService,
  ) {}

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

    return this.prisma
      .$transaction(async (tx) => {
        if (dto.idempotencyKey) {
          const original = await this.findSubmittedSale(
            tx,
            dto.storeId,
            dto.idempotencyKey,
            requestHash,
          );
          if (original) return { salesOrder: original, isNew: false };
        }

        // 1. Validate branch exists and belongs to the store
        const branch = await tx.branch.findUnique({
          where: { id: dto.branchId },
        });
        if (!branch) {
          throw new BadRequestException('Branch not found');
        }
        if (branch.archivedAt) {
          throw new BadRequestException(
            'Archived branches cannot accept new orders',
          );
        }
        if (branch.storeId !== dto.storeId) {
          throw new BadRequestException(
            'Branch does not belong to specified store',
          );
        }

        // 2. Validate customer belongs to the store if specified
        if (dto.customerId) {
          const customer = await tx.customer.findUnique({
            where: { id: dto.customerId },
          });
          if (!customer) {
            throw new BadRequestException('Customer not found');
          }
          if (customer.storeId !== dto.storeId) {
            throw new BadRequestException(
              'Customer does not belong to specified store',
            );
          }
        }

        // 3. Deduplicate product IDs and validate tenant ownership + active status
        const uniqueProductIds = Array.from(
          new Set(dto.items.map((item) => item.productId)),
        );
        const products = await tx.product.findMany({
          where: { id: { in: uniqueProductIds } },
        });

        if (products.length !== uniqueProductIds.length) {
          throw new BadRequestException('One or more products were not found');
        }

        for (const product of products) {
          if (product.storeId !== dto.storeId) {
            throw new BadRequestException(
              `Product ${product.name} does not belong to store ${dto.storeId}`,
            );
          }
          if (!product.isActive || product.archivedAt) {
            throw new BadRequestException(
              `Product ${product.name} is inactive`,
            );
          }
        }

        const status = dto.status ?? SalesOrderStatus.COMPLETED;
        const completedAt =
          status === SalesOrderStatus.COMPLETED
            ? await joinCashShift(tx, dto.branchId)
            : undefined;

        const productById = new Map(
          products.map((product) => [product.id, product]),
        );

        // 4. Calculate item line totals and totalAmount with rounding
        const items = dto.items.map((item) => {
          const product = productById.get(item.productId)!;
          const unitPrice = item.unitPrice ?? Number(product.price);
          const unitCost = Number(product.cost ?? 0);
          const lineTotal = Math.round(unitPrice * item.quantity * 100) / 100;

          return {
            productId: item.productId,
            quantity: item.quantity,
            unitPrice,
            unitCost,
            lineTotal,
          };
        });

        const subtotal =
          Math.round(
            items.reduce((total, item) => total + item.lineTotal, 0) * 100,
          ) / 100;
        let promoCodeId: string | undefined;
        let promoDiscount = 0;
        if (dto.promoCode?.trim()) {
          const normalizedCode = dto.promoCode.trim().toUpperCase();
          await lockPromoCode(tx, dto.storeId, normalizedCode);
          const promo = await tx.promoCode.findUnique({
            where: {
              storeId_code: { storeId: dto.storeId, code: normalizedCode },
            },
          });
          if (!promo) {
            throw new NotFoundException(
              `Promo code ${normalizedCode} not found`,
            );
          }
          promoDiscount = Number(
            computePromoDiscount(promo, new Decimal(subtotal)).toFixed(2),
          );
          promoCodeId = promo.id;
          await tx.promoCode.update({
            where: { id: promo.id },
            data: { usedCount: { increment: 1 } },
          });
        }

        const manualDiscount =
          Math.round((dto.discountAmount ?? 0) * 100) / 100;
        if (manualDiscount > subtotal) {
          throw new BadRequestException(
            'Discount cannot exceed order subtotal',
          );
        }

        const pointsToRedeem = dto.pointsToRedeem ?? 0;
        let pointValue = 1;
        if (pointsToRedeem > 0) {
          const store = await tx.store.findUniqueOrThrow({
            where: { id: dto.storeId },
            select: { pointValue: true },
          });
          pointValue = store.pointValue.toNumber();
          const maxPoints = maxPointsFor(
            subtotal,
            manualDiscount,
            promoDiscount,
            pointValue,
          );
          if (pointsToRedeem > maxPoints) {
            throw new BadRequestException({
              code: 'POINTS_EXCEED_ORDER',
              message: `This order can use at most ${maxPoints} points`,
            });
          }
          if (!dto.customerId) {
            throw new BadRequestException(
              'Select a customer to redeem loyalty points',
            );
          }
          await lockCustomerPoints(tx, dto.customerId);
          const agg = await tx.customerPointEntry.aggregate({
            where: { customerId: dto.customerId },
            _sum: { points: true },
          });
          const availablePoints = agg._sum.points ?? 0;
          if (pointsToRedeem > availablePoints) {
            throw new BadRequestException(
              `Insufficient loyalty points (available: ${availablePoints})`,
            );
          }
        }

        const { taxRate, taxInclusive } = await this.taxTerms(tx, dto);
        const totals = calculateSaleTotals({
          subtotal,
          manualDiscount,
          promoDiscount,
          pointsRedeemed: pointsToRedeem,
          pointValue,
          taxRate,
          taxInclusive,
        });
        const { totalAmount } = totals;
        const splitPayments = dto.payments?.length
          ? dto.payments.map((payment) => ({
              method: payment.method,
              amount: Math.round(payment.amount * 100) / 100,
              reference: payment.reference?.trim() || null,
            }))
          : null;
        if (splitPayments) {
          const splitSum =
            Math.round(
              splitPayments.reduce((sum, item) => sum + item.amount, 0) * 100,
            ) / 100;
          if (Math.abs(splitSum - totalAmount) > 0.01) {
            throw new BadRequestException(
              `Split payment total (${splitSum.toFixed(2)}) must match order total (${totalAmount.toFixed(2)})`,
            );
          }
        }
        const paymentMethod =
          dto.paymentMethod ?? splitPayments?.[0]?.method ?? PaymentMethod.CASH;

        const paidByGiftCard =
          paymentMethod === PaymentMethod.GIFT_CARD ||
          splitPayments?.some((p) => p.method === PaymentMethod.GIFT_CARD);
        const giftCardId =
          paidByGiftCard && dto.giftCardCode?.trim()
            ? await this.findUsableGiftCardId(tx, dto.storeId, dto.giftCardCode)
            : undefined;

        // 5. Create sales order record
        const salesOrder = await tx.salesOrder.create({
          data: {
            orderNumber: dto.orderNumber,
            receiptToken: randomBytes(18).toString('base64url'),
            status,
            completedAt,
            ...totals,
            manualDiscount,
            taxRate,
            taxInclusive,
            paymentMethod,
            promoCodeId,
            pointsRedeemed: pointsToRedeem,
            pointValue,
            giftCardId,
            idempotencyKey: dto.idempotencyKey,
            requestHash,
            storeId: dto.storeId,
            branchId: dto.branchId,
            customerId: dto.customerId,
            userId,
            ...(splitPayments ? { payments: { create: splitPayments } } : {}),
            items: { create: items },
          },
          include: {
            items: { include: { product: true } },
            customer: true,
            branch: true,
            user: { select: PUBLIC_USER_SELECT },
          },
        });

        if (dto.customerId && pointsToRedeem > 0) {
          await tx.customerPointEntry.create({
            data: {
              customerId: dto.customerId,
              salesOrderId: salesOrder.id,
              type: PointEntryType.REDEEM,
              points: -pointsToRedeem,
              note: `Redeemed on ${dto.orderNumber}`,
            },
          });
        }

        // 6. If COMPLETED, deduct stock via inventory domain service & sync metrics
        if (completedAt) {
          await this.completeSale(
            tx,
            {
              id: salesOrder.id,
              orderNumber: dto.orderNumber,
              storeId: dto.storeId,
              branchId: dto.branchId,
              customerId: dto.customerId,
              giftCardId,
              paymentMethod,
              totalAmount,
              completedAt,
              items,
              payments: splitPayments ?? [],
            },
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
      })
      .then(({ salesOrder, isNew }) => {
        if (isNew && salesOrder.status === SalesOrderStatus.COMPLETED) {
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

  /** The store's tax settings, unless the sale says otherwise. */
  private async taxTerms(
    tx: Prisma.TransactionClient,
    { storeId, taxRate, taxInclusive }: CreateSalesOrderDto,
  ) {
    if (taxRate !== undefined && taxInclusive !== undefined) {
      return { taxRate, taxInclusive };
    }
    const store = await tx.store.findUniqueOrThrow({
      where: { id: storeId },
      select: { taxRate: true, taxInclusive: true },
    });
    return {
      taxRate: taxRate ?? store.taxRate.toNumber(),
      taxInclusive: taxInclusive ?? store.taxInclusive,
    };
  }

  private async earnPoints(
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

  /** Returns the sale an earlier request with this key created, if there is one. */
  private async findSubmittedSale(
    tx: Prisma.TransactionClient,
    storeId: string,
    idempotencyKey: string,
    requestHash?: string,
  ) {
    // Held until commit, so a retry waits for the first request to finish.
    await tx.$executeRaw`
      SELECT pg_advisory_xact_lock(hashtextextended(${`sale:${storeId}:${idempotencyKey}`}, 0))
    `;
    const original = await tx.salesOrder.findUnique({
      where: { storeId_idempotencyKey: { storeId, idempotencyKey } },
      include: {
        items: { include: { product: true } },
        customer: true,
        branch: true,
        user: { select: PUBLIC_USER_SELECT },
      },
    });
    if (original && original.requestHash !== requestHash) {
      throw new ConflictException({
        code: 'SALE_REFERENCE_REUSED',
        message: 'This sale reference already belongs to a different sale.',
      });
    }
    return original;
  }

  /** Everything that happens once a sale is final, for new sales and approved drafts. */
  private async completeSale(
    tx: Prisma.TransactionClient,
    sale: CompletedSale,
    actorId: string,
    stockNote: string,
  ) {
    const stockItems = await this.expandBundleStockItems(tx, sale.items);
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

    if (sale.customerId) await this.earnPoints(tx, sale, total);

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
      await this.redeemGiftCardForOrder(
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

  private orderFilters(query?: SalesOrderQueryDto) {
    const where: Prisma.SalesOrderWhereInput = {};

    if (query?.storeId) {
      where.storeId = query.storeId;
    }

    if (query?.branchId) {
      where.branchId = query.branchId;
    }

    if (query?.status) {
      where.status = query.status;
    }

    if (query?.search?.trim()) {
      const search = query.search.trim();
      where.OR = [
        { orderNumber: { contains: search, mode: 'insensitive' } },
        { customer: { name: { contains: search, mode: 'insensitive' } } },
      ];
    }

    return where;
  }

  findAll(query?: SalesOrderQueryDto) {
    const where = this.orderFilters(query);
    const cursor = resolveCursorOption(query);
    const skip = resolvePaginationSkip({ ...query, limit: query?.limit ?? 50 });

    return this.prisma.salesOrder.findMany({
      where,
      take: query?.limit ?? 50,
      skip,
      ...(cursor ? { cursor } : {}),
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      include: {
        items: { include: { product: true } },
        customer: true,
        branch: true,
        user: { select: PUBLIC_USER_SELECT },
      },
    });
  }

  async report(query: SalesOrderReportQueryDto) {
    const timeZone = await resolveStoreTimezone(this.prisma, query.storeId);
    const start = zonedDayStart(query.startDate, timeZone);
    const end = zonedDayStart(query.endDate, timeZone);
    if (
      !Number.isFinite(start.getTime()) ||
      !Number.isFinite(end.getTime()) ||
      end < start
    ) {
      throw new BadRequestException('Choose a valid order date range');
    }
    const endExclusive = zonedNextDayStart(query.endDate, timeZone);
    const orders = await this.prisma.salesOrder.findMany({
      where: {
        ...this.orderFilters(query),
        createdAt: { gte: start, lt: endExclusive },
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: {
        orderNumber: true,
        createdAt: true,
        status: true,
        subtotal: true,
        discountAmount: true,
        taxAmount: true,
        totalAmount: true,
        refundedAmount: true,
        branch: { select: { name: true } },
        customer: { select: { name: true } },
      },
    });
    return orders.map(
      ({
        orderNumber,
        createdAt,
        status,
        subtotal,
        discountAmount,
        taxAmount,
        totalAmount,
        refundedAmount,
        branch,
        customer,
      }) => ({
        orderNumber,
        createdAt,
        status,
        branchName: branch.name,
        customerName: customer?.name ?? '',
        subtotal: subtotal.toFixed(2),
        discountAmount: discountAmount.toFixed(2),
        taxAmount: taxAmount.toFixed(2),
        totalAmount: totalAmount.toFixed(2),
        refundAmount: (status === SalesOrderStatus.REFUNDED
          ? totalAmount
          : refundedAmount
        ).toFixed(2),
      }),
    );
  }

  async summarize(storeId?: string) {
    const totals = await this.prisma.salesOrder.groupBy({
      by: ['status'],
      where: {
        storeId,
        status: { in: [SalesOrderStatus.COMPLETED, SalesOrderStatus.DRAFT] },
      },
      _count: { _all: true },
      _sum: { totalAmount: true, refundedAmount: true },
    });
    const completed = totals.find(
      ({ status }) => status === SalesOrderStatus.COMPLETED,
    );
    const draft = totals.find(
      ({ status }) => status === SalesOrderStatus.DRAFT,
    );

    return {
      completedTotal: new Decimal(completed?._sum.totalAmount ?? 0)
        .minus(completed?._sum.refundedAmount ?? 0)
        .toString(),
      completedCount: completed?._count._all ?? 0,
      draftCount: draft?._count._all ?? 0,
    };
  }

  findOne(id: string) {
    return this.prisma.salesOrder.findUniqueOrThrow({
      where: { id },
      include: orderDetailInclude,
    });
  }

  async findPublicReceipt(token: string) {
    const cleanToken = token.trim();
    if (!/^[A-Za-z0-9_-]{12,64}$/.test(cleanToken)) {
      throw new NotFoundException('Receipt not found');
    }
    const order = await this.prisma.salesOrder.findUnique({
      where: { receiptToken: cleanToken },
      select: {
        orderNumber: true,
        status: true,
        subtotal: true,
        discountAmount: true,
        taxAmount: true,
        taxInclusive: true,
        totalAmount: true,
        refundedAmount: true,
        paymentMethod: true,
        createdAt: true,
        store: { select: { name: true, currency: true, timezone: true } },
        branch: { select: { name: true, address: true } },
        items: {
          select: {
            quantity: true,
            unitPrice: true,
            lineTotal: true,
            product: { select: { name: true, sku: true } },
          },
        },
      },
    });
    if (!order || order.status === SalesOrderStatus.DRAFT) {
      throw new NotFoundException('Receipt not found');
    }
    return order;
  }

  refund(id: string, dto: CreateSalesRefundDto, actorId: string) {
    return this.prisma.$transaction(async (tx) => {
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
    const refundStockItems = await this.expandBundleStockItems(
      tx,
      refund.items,
    );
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
      issuedGiftCardCode = await this.issueRefundGiftCard(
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

  private async issueRefundGiftCard(
    tx: Prisma.TransactionClient,
    order: SaleWithItems,
    refundId: string,
    amount: Decimal,
    rawCode?: string,
  ): Promise<string> {
    const trimmed = rawCode?.trim().toUpperCase();
    if (trimmed) {
      await lockGiftCardByCode(tx, order.storeId, trimmed);
      const existing = await tx.giftCard.findUnique({
        where: { storeId_code: { storeId: order.storeId, code: trimmed } },
      });
      if (!existing) {
        throw new NotFoundException(`Gift card ${trimmed} not found`);
      }
      if (!existing.isActive) {
        throw new BadRequestException('Gift card is inactive');
      }
      const nextBalance = new Decimal(existing.balance)
        .add(amount)
        .toDecimalPlaces(2);
      await tx.giftCard.update({
        where: { id: existing.id },
        data: { balance: nextBalance },
      });
      await tx.giftCardTransaction.create({
        data: {
          giftCardId: existing.id,
          salesOrderId: order.id,
          type: GiftCardTransactionType.REFUND_CREDIT,
          amount,
          note: `Store credit refund for ${order.orderNumber}`,
        },
      });
      return existing.code;
    }

    const mintedCode = `SC-${order.orderNumber
      .replace(/[^A-Z0-9]/gi, '')
      .slice(-8)
      .toUpperCase()}-${refundId.slice(0, 6).toUpperCase()}`;
    await tx.giftCard.create({
      data: {
        storeId: order.storeId,
        code: mintedCode,
        initialBalance: amount,
        balance: amount,
        customerId: order.customerId ?? null,
        transactions: {
          create: {
            salesOrderId: order.id,
            type: GiftCardTransactionType.REFUND_CREDIT,
            amount,
            note: `Store credit refund for ${order.orderNumber}`,
          },
        },
      },
    });
    return mintedCode;
  }

  private async reverseRemainingSale(
    tx: Prisma.TransactionClient,
    order: SaleWithItems,
    actorId: string,
    note: string,
    date: Date,
  ) {
    const items = remainingSaleItems(order.items);
    const stockItems = await this.expandBundleStockItems(tx, items);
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
    await this.refundGiftCardRedemptions(
      tx,
      order.id,
      order.orderNumber,
      unrefunded,
    );
  }

  private async findUsableGiftCardId(
    tx: Prisma.TransactionClient,
    storeId: string,
    rawCode: string,
  ) {
    const code = rawCode.trim().toUpperCase();
    const card = await tx.giftCard.findUnique({
      where: { storeId_code: { storeId, code } },
    });
    if (!card?.isActive) {
      throw new NotFoundException(`Active gift card ${code} not found`);
    }
    return card.id;
  }

  private async redeemGiftCardForOrder(
    tx: Prisma.TransactionClient,
    giftCardId: string,
    amount: Decimal,
    salesOrderId: string,
    orderNumber: string,
  ) {
    await lockGiftCard(tx, giftCardId);
    const card = await tx.giftCard.findUnique({ where: { id: giftCardId } });
    if (!card?.isActive) {
      throw new NotFoundException('The gift card for this sale is not active');
    }
    if (card.expiresAt && card.expiresAt < new Date()) {
      throw new BadRequestException(`Gift card ${card.code} has expired`);
    }
    const balance = new Decimal(card.balance);
    const charge = amount.toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
    if (balance.lessThan(charge)) {
      throw new BadRequestException(
        `Insufficient gift card balance (available: ${balance.toFixed(2)})`,
      );
    }
    await tx.giftCard.update({
      where: { id: card.id },
      data: { balance: balance.minus(charge) },
    });
    await tx.giftCardTransaction.create({
      data: {
        giftCardId: card.id,
        salesOrderId,
        type: GiftCardTransactionType.REDEEM,
        amount: charge.negated(),
        note: `POS order ${orderNumber}`,
      },
    });
  }

  private async refundGiftCardRedemptions(
    tx: Prisma.TransactionClient,
    salesOrderId: string,
    orderNumber: string,
    unrefunded: Decimal,
  ) {
    let creditLeft = unrefunded;
    const redemptions = await tx.giftCardTransaction.findMany({
      where: { salesOrderId, type: GiftCardTransactionType.REDEEM },
    });
    for (const entry of redemptions) {
      // Item refunds already paid part of the sale back another way.
      const credit = Decimal.min(new Decimal(entry.amount).abs(), creditLeft);
      if (credit.lte(0)) continue;
      creditLeft = creditLeft.minus(credit);
      await tx.giftCard.update({
        where: { id: entry.giftCardId },
        data: { balance: { increment: credit } },
      });
      await tx.giftCardTransaction.create({
        data: {
          giftCardId: entry.giftCardId,
          salesOrderId,
          type: GiftCardTransactionType.REFUND_CREDIT,
          amount: credit,
          note: `Refund credit for ${orderNumber}`,
        },
      });
    }
  }

  updateDraftItems(
    id: string,
    dto: UpdateDraftItemsDto,
    actorId: string,
    actorRole: string,
  ) {
    return this.prisma.$transaction(async (tx) => {
      await lockSalesOrder(tx, id);
      const order = await tx.salesOrder.findUniqueOrThrow({
        where: { id },
        include: { items: true },
      });
      if (
        order.status !== SalesOrderStatus.DRAFT ||
        order.updatedAt.getTime() !== Date.parse(dto.updatedAt)
      ) {
        throw new ConflictException({
          code: 'DRAFT_ORDER_CHANGED',
          message: 'This order has changed. Reload it before editing again.',
        });
      }

      const existingItems = new Map(order.items.map((item) => [item.id, item]));
      const requestedIds = dto.items.flatMap((item) =>
        item.id ? [item.id] : [],
      );
      const retainedIds = new Set(requestedIds);
      if (retainedIds.size !== requestedIds.length) {
        throw new BadRequestException('Draft item IDs must be unique');
      }
      if (
        dto.items.some(
          (item) =>
            item.id && existingItems.get(item.id)?.productId !== item.productId,
        )
      ) {
        throw new BadRequestException(
          'An existing draft line must keep its original product',
        );
      }
      const deletedIds = order.items
        .filter((item) => !retainedIds.has(item.id))
        .map((item) => item.id);
      if (deletedIds.length && actorRole !== Role.OWNER) {
        throw new ForbiddenException(
          'Only owners can remove saved draft items',
        );
      }

      const newProductIds = [
        ...new Set(
          dto.items.filter((item) => !item.id).map((item) => item.productId),
        ),
      ];
      const products = newProductIds.length
        ? await tx.product.findMany({
            where: {
              id: { in: newProductIds },
              storeId: order.storeId,
              isActive: true,
              archivedAt: null,
            },
            select: { id: true, price: true, cost: true },
          })
        : [];
      const prices = new Map(
        products.map((product) => [product.id, product.price]),
      );
      const costs = new Map(
        products.map((product) => [product.id, product.cost]),
      );
      if (prices.size !== newProductIds.length) {
        throw new BadRequestException(
          'New draft items must be active products from the order’s store',
        );
      }

      const update: Prisma.SalesOrderItemUpdateWithWhereUniqueWithoutSalesOrderInput[] =
        [];
      const create: Prisma.SalesOrderItemUncheckedCreateWithoutSalesOrderInput[] =
        [];
      let subtotal = new Decimal(0);
      for (const item of dto.items) {
        const unitPrice = item.id
          ? existingItems.get(item.id)!.unitPrice
          : prices.get(item.productId)!;
        const lineTotal = unitPrice
          .times(item.quantity)
          .toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
        subtotal = subtotal.plus(lineTotal);
        if (item.id) {
          update.push({
            where: { id: item.id },
            data: { quantity: item.quantity, lineTotal },
          });
        } else {
          create.push({
            productId: item.productId,
            unitPrice,
            unitCost: costs.get(item.productId) ?? new Decimal(0),
            quantity: item.quantity,
            lineTotal,
          });
        }
      }

      const updated = await tx.salesOrder.update({
        where: { id },
        data: {
          ...(await repriceDraft(tx, order, subtotal)),
          updatedAt: new Date(
            Math.max(Date.now(), order.updatedAt.getTime() + 1),
          ),
          items: { update, create, deleteMany: { id: { in: deletedIds } } },
        },
        include: orderDetailInclude,
      });
      await recordSaleActivity(
        tx,
        'SALE_EDITED',
        actorId,
        updated,
        updated.updatedAt,
      );
      return updated;
    });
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
          include: {
            items: { include: { product: true } },
            customer: true,
            branch: true,
            user: { select: PUBLIC_USER_SELECT },
          },
        });

        let completedAt: Date | undefined;
        let cancelledAt: Date | undefined;
        let giftCardId = existing.giftCardId;
        if (giftCardCode?.trim()) {
          if (existing.status !== SalesOrderStatus.DRAFT) {
            throw new BadRequestException(
              'The gift card can only be changed while the order is a draft',
            );
          }
          giftCardId = await this.findUsableGiftCardId(
            tx,
            existing.storeId,
            giftCardCode,
          );
        }

        if (dto.status && dto.status !== existing.status) {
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
            await this.completeSale(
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
            await this.reverseRemainingSale(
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
          include: {
            items: { include: { product: true } },
            customer: true,
            branch: true,
            user: { select: PUBLIC_USER_SELECT },
          },
        });
        if (dto.status && dto.status !== existing.status) {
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
        await this.reverseRemainingSale(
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

  streamReportCsv(
    query: SalesOrderReportQueryDto,
    includeCustomer = false,
  ): Readable {
    const prisma = this.prisma;
    const escapeCell = (raw: string | number | null | undefined): string => {
      const text = raw === null || raw === undefined ? '' : String(raw);
      const safe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
      return `"${safe.replace(/"/g, '""')}"`;
    };

    async function* generateChunks(): AsyncGenerator<string> {
      const timeZone = await resolveStoreTimezone(prisma, query.storeId);
      const start = zonedDayStart(query.startDate, timeZone);
      const end = zonedNextDayStart(query.endDate, timeZone);
      const search = query.search?.trim();

      const where: Prisma.SalesOrderWhereInput = {
        storeId: query.storeId,
        branchId: query.branchId,
        status: query.status,
        createdAt: { gte: start, lt: end },
        ...(search
          ? {
              OR: [
                { orderNumber: { contains: search, mode: 'insensitive' } },
                ...(includeCustomer
                  ? [
                      {
                        customer: {
                          name: {
                            contains: search,
                            mode: 'insensitive' as const,
                          },
                        },
                      },
                    ]
                  : []),
              ],
            }
          : {}),
      };

      yield '\uFEFF"Order Number","Status","Branch","Customer","Subtotal","Discount","Tax","Total Amount","Refunded Amount","Payment Method","Created At"\n';

      const batchSize = 500;
      let cursorId: string | undefined;

      while (true) {
        const rows = await prisma.salesOrder.findMany({
          where,
          select: {
            id: true,
            orderNumber: true,
            status: true,
            subtotal: true,
            discountAmount: true,
            taxAmount: true,
            totalAmount: true,
            refundedAmount: true,
            paymentMethod: true,
            createdAt: true,
            branch: { select: { name: true } },
            customer: includeCustomer ? { select: { name: true } } : false,
          },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          cursor: cursorId ? { id: cursorId } : undefined,
          skip: cursorId ? 1 : 0,
          take: batchSize,
        });

        if (!rows.length) {
          break;
        }

        const chunk = rows
          .map((row) =>
            [
              escapeCell(row.orderNumber),
              escapeCell(row.status),
              escapeCell(row.branch?.name ?? ''),
              escapeCell(includeCustomer ? (row.customer?.name ?? '') : ''),
              escapeCell(row.subtotal.toString()),
              escapeCell(row.discountAmount.toString()),
              escapeCell(row.taxAmount.toString()),
              escapeCell(row.totalAmount.toString()),
              escapeCell(row.refundedAmount.toString()),
              escapeCell(row.paymentMethod),
              escapeCell(row.createdAt.toISOString()),
            ].join(','),
          )
          .join('\n');

        yield `${chunk}\n`;

        if (rows.length < batchSize) {
          break;
        }
        cursorId = rows[rows.length - 1].id;
      }
    }

    return Readable.from(generateChunks());
  }

  private async expandBundleStockItems(
    tx: Prisma.TransactionClient,
    items: Array<{ productId: string; quantity: number }>,
  ): Promise<Array<{ productId: string; quantity: number }>> {
    if (!items.length || !tx.productBundleItem?.findMany) {
      return items;
    }
    const productIds = Array.from(new Set(items.map((i) => i.productId)));
    const bundleLinks = await tx.productBundleItem.findMany({
      where: { bundleProductId: { in: productIds } },
      select: {
        bundleProductId: true,
        componentProductId: true,
        quantity: true,
      },
    });
    if (!bundleLinks.length) {
      return items;
    }
    const byBundle = new Map<
      string,
      Array<{ componentProductId: string; quantity: number }>
    >();
    for (const link of bundleLinks) {
      const list = byBundle.get(link.bundleProductId) ?? [];
      list.push({
        componentProductId: link.componentProductId,
        quantity: link.quantity,
      });
      byBundle.set(link.bundleProductId, list);
    }

    const expanded: Array<{ productId: string; quantity: number }> = [];
    for (const item of items) {
      const components = byBundle.get(item.productId);
      if (!components?.length) {
        expanded.push(item);
      } else {
        for (const comp of components) {
          expanded.push({
            productId: comp.componentProductId,
            quantity: item.quantity * comp.quantity,
          });
        }
      }
    }
    return expanded;
  }
}
