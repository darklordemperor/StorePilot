import { Decimal } from '@prisma/client/runtime/client';
import { randomBytes } from 'node:crypto';
import { BadRequestException, ConflictException } from '@nestjs/common';
import { joinCashShift } from '../cash-shifts/shift-lock';
import type { Prisma } from '../generated/prisma/client';
import { PointEntryType, SalesOrderStatus } from '../generated/prisma/enums';
import type { CreateSalesOrderDto } from './dto/create-sales-order.dto';
import { saleInclude } from './sale-selects';
import { priceSale, salePayments } from './sale-pricing';

/** Returns the sale an earlier request with this key created, if there is one. */
export async function findSubmittedSale(
  tx: Prisma.TransactionClient,
  storeId: string,
  idempotencyKey: string,
  actorId: string,
  requestHash?: string,
) {
  // Held until commit, so a retry waits for the first request to finish.
  await tx.$executeRaw`
      SELECT pg_advisory_xact_lock(hashtextextended(${`sale:${storeId}:${idempotencyKey}`}, 0))
    `;
  const original = await tx.salesOrder.findUnique({
    where: { storeId_idempotencyKey: { storeId, idempotencyKey } },
    include: saleInclude,
  });
  if (
    original &&
    (original.userId !== actorId || original.requestHash !== requestHash)
  ) {
    throw new ConflictException({
      code: 'SALE_REFERENCE_REUSED',
      message: 'This sale reference already belongs to a different sale.',
    });
  }

  return original;
}

async function validateSaleParties(
  tx: Prisma.TransactionClient,
  dto: CreateSalesOrderDto,
) {
  const branch = await tx.branch.findUnique({
    where: { id: dto.branchId },
    select: { storeId: true, archivedAt: true },
  });
  if (!branch) {
    throw new BadRequestException('Branch not found');
  }

  if (branch.archivedAt) {
    throw new BadRequestException('Archived branches cannot accept new orders');
  }

  if (branch.storeId !== dto.storeId) {
    throw new BadRequestException('Branch does not belong to specified store');
  }

  if (dto.customerId) {
    const customer = await tx.customer.findUnique({
      where: { id: dto.customerId },
      select: { storeId: true },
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
}

// Only request-local work belongs here. Prices and store policy must be read in the transaction.
export function prepareSale(dto: CreateSalesOrderDto) {
  return {
    uniqueProductIds: [...new Set(dto.items.map((item) => item.productId))],
    receiptToken: randomBytes(18).toString('base64url'),
    status: dto.status ?? SalesOrderStatus.COMPLETED,
  };
}

async function loadSaleProducts(
  tx: Prisma.TransactionClient,
  dto: CreateSalesOrderDto,
  uniqueProductIds: string[],
) {
  const products = await tx.product.findMany({
    where: { id: { in: uniqueProductIds } },
    select: {
      id: true,
      name: true,
      storeId: true,
      price: true,
      cost: true,
      isActive: true,
      archivedAt: true,
    },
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
      throw new BadRequestException(`Product ${product.name} is inactive`);
    }
  }

  return new Map(products.map((product) => [product.id, product]));
}

function priceItems(
  dto: CreateSalesOrderDto,
  productById: Awaited<ReturnType<typeof loadSaleProducts>>,
) {
  const items = dto.items.map((item) => {
    const product = productById.get(item.productId)!;
    const unitPrice = item.unitPrice ?? Number(product.price);
    const unitCost = Number(product.cost ?? 0);
    const lineTotal = new Decimal(unitPrice)
      .times(item.quantity)
      .toDecimalPlaces(2, Decimal.ROUND_HALF_UP)
      .toNumber();

    return {
      productId: item.productId,
      quantity: item.quantity,
      unitPrice,
      unitCost,
      lineTotal,
    };
  });

  const subtotal = items
    .reduce((total, item) => total.plus(item.lineTotal), new Decimal(0))
    .toNumber();
  return { items, subtotal };
}

export async function insertSale(
  tx: Prisma.TransactionClient,
  dto: CreateSalesOrderDto,
  userId: string,
  prepared: ReturnType<typeof prepareSale>,
  requestHash?: string,
) {
  await validateSaleParties(tx, dto);
  const { status, uniqueProductIds, receiptToken } = prepared;
  const productById = await loadSaleProducts(tx, dto, uniqueProductIds);
  const completedAt =
    status === SalesOrderStatus.COMPLETED
      ? await joinCashShift(tx, dto.branchId)
      : undefined;

  const { items, subtotal } = priceItems(dto, productById);

  const {
    totals,
    manualDiscount,
    taxRate,
    taxInclusive,
    promoCodeId,
    pointsToRedeem,
    pointValue,
  } = await priceSale(tx, dto, subtotal);
  const { totalAmount } = totals;
  const { paymentMethod, splitPayments, giftCardId } = await salePayments(
    tx,
    dto,
    totalAmount,
  );
  const salesOrder = await tx.salesOrder.create({
    data: {
      orderNumber: dto.orderNumber,
      receiptToken,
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
    include: saleInclude,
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

  const completion = completedAt
    ? {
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
      }
    : undefined;
  return { salesOrder, status, completion };
}
