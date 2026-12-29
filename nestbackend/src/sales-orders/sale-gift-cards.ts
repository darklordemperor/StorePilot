import { BadRequestException, NotFoundException } from '@nestjs/common';
import { Decimal } from '@prisma/client/runtime/client';
import type { Prisma } from '../generated/prisma/client';
import {
  GiftCardTransactionType,
  SalesOrderStatus,
} from '../generated/prisma/enums';
import { lockGiftCard, lockGiftCardByCode } from '../gift-cards/lock-gift-card';
import type { SaleWithItems } from './sale-selects';

export async function issueRefundGiftCard(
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

export async function findUsableGiftCardId(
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

export async function redeemGiftCardForOrder(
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

export async function refundGiftCardRedemptions(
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

export async function resolveOrderGiftCard(
  tx: Prisma.TransactionClient,
  existing: Pick<SaleWithItems, 'storeId' | 'status' | 'giftCardId'>,
  giftCardCode?: string,
) {
  if (!giftCardCode?.trim()) return existing.giftCardId;
  if (existing.status !== SalesOrderStatus.DRAFT) {
    throw new BadRequestException(
      'The gift card can only be changed while the order is a draft',
    );
  }

  return findUsableGiftCardId(tx, existing.storeId, giftCardCode);
}
