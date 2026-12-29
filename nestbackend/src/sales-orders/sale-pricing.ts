import { BadRequestException, NotFoundException } from '@nestjs/common';
import { Decimal } from '@prisma/client/runtime/client';
import { lockCustomerPoints } from '../customers/lock-customer-points';
import type { Prisma } from '../generated/prisma/client';
import { PaymentMethod } from '../generated/prisma/enums';
import { lockPromoCode } from '../promo-codes/lock-promo-code';
import { computePromoDiscount } from '../promo-codes/promo-codes.service';
import { calculateSaleTotals, maxPointsFor } from './sale-totals';
import type { CreateSalesOrderDto } from './dto/create-sales-order.dto';
import { findUsableGiftCardId } from './sale-gift-cards';

async function reservePromo(
  tx: Prisma.TransactionClient,
  dto: CreateSalesOrderDto,
  subtotal: number,
) {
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
      throw new NotFoundException(`Promo code ${normalizedCode} not found`);
    }
    if (promo.personal) {
      const eligible =
        dto.customerId &&
        dto.status !== 'DRAFT' &&
        (await tx.$queryRaw<{ id: string }[]>`
        SELECT c.id FROM "Customer" c JOIN "CrmMember" m ON c.id=m."customerId"
        WHERE m."promoId"=${promo.id} AND c.id=${dto.customerId} AND c."storeId"=${dto.storeId}
        AND c."marketingOptIn" FOR NO KEY UPDATE OF c`);
      if (!eligible || !eligible.length)
        throw new BadRequestException(
          'Campaign requires the eligible customer at checkout',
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

  return { promoCodeId, promoDiscount };
}

async function validateRedemption(
  tx: Prisma.TransactionClient,
  dto: CreateSalesOrderDto,
  subtotal: number,
  manualDiscount: number,
  promoDiscount: number,
) {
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

  return { pointsToRedeem, pointValue };
}

/** The store's tax settings, unless the sale says otherwise. */
async function taxTerms(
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

export async function priceSale(
  tx: Prisma.TransactionClient,
  dto: CreateSalesOrderDto,
  subtotal: number,
) {
  const { promoCodeId, promoDiscount } = await reservePromo(tx, dto, subtotal);
  const manualDiscount = new Decimal(dto.discountAmount ?? 0)
    .toDecimalPlaces(2, Decimal.ROUND_HALF_UP)
    .toNumber();
  if (manualDiscount > subtotal) {
    throw new BadRequestException('Discount cannot exceed order subtotal');
  }

  const { pointsToRedeem, pointValue } = await validateRedemption(
    tx,
    dto,
    subtotal,
    manualDiscount,
    promoDiscount,
  );
  const { taxRate, taxInclusive } = await taxTerms(tx, dto);
  const totals = calculateSaleTotals({
    subtotal,
    manualDiscount,
    promoDiscount,
    pointsRedeemed: pointsToRedeem,
    pointValue,
    taxRate,
    taxInclusive,
  });

  return {
    totals,
    manualDiscount,
    taxRate,
    taxInclusive,
    promoCodeId,
    pointsToRedeem,
    pointValue,
  };
}

export async function salePayments(
  tx: Prisma.TransactionClient,
  dto: CreateSalesOrderDto,
  totalAmount: number,
) {
  const splitPayments = dto.payments?.length
    ? dto.payments.map((payment) => ({
        method: payment.method,
        amount: new Decimal(payment.amount)
          .toDecimalPlaces(2, Decimal.ROUND_HALF_UP)
          .toNumber(),
        reference: payment.reference?.trim() || null,
      }))
    : null;
  if (splitPayments) {
    const splitSum = splitPayments.reduce(
      (sum, item) => sum.plus(item.amount),
      new Decimal(0),
    );
    if (!splitSum.equals(totalAmount)) {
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
      ? await findUsableGiftCardId(tx, dto.storeId, dto.giftCardCode)
      : undefined;

  return { paymentMethod, splitPayments, giftCardId };
}
