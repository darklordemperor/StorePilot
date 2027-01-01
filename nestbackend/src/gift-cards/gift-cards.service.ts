import { mutation } from '../common/mutation-receipt';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Decimal } from '@prisma/client/runtime/client';
import type { CurrentUser } from '../auth/current-user.decorator';
import {
  PaginationQueryDto,
  resolvePaginationSkip,
} from '../common/dto/pagination-query.dto';
import {
  assertStoreAccess,
  resolveTenantStoreId,
} from '../common/tenant-scope';
import { GiftCardTransactionType } from '../generated/prisma/enums';
import { PrismaService } from '../prisma/prisma.service';
import {
  AdjustGiftCardDto,
  CreateGiftCardDto,
  RedeemGiftCardDto,
  TopUpGiftCardDto,
} from './dto/gift-card.dto';
import { lockGiftCard, lockGiftCardByCode } from './lock-gift-card';

@Injectable()
export class GiftCardsService {
  constructor(private readonly prisma: PrismaService) {}

  findAll(query: PaginationQueryDto, user?: CurrentUser) {
    const storeId = resolveTenantStoreId(user, query.storeId);
    const search = query.search?.trim();
    const contains = { contains: search, mode: 'insensitive' as const };
    return this.prisma.giftCard.findMany({
      where: {
        storeId,
        OR: search
          ? [{ code: contains }, { customer: { name: contains } }]
          : undefined,
      },
      include: {
        customer: { select: { id: true, name: true } },
        transactions: { orderBy: { createdAt: 'desc' }, take: 5 },
      },
      orderBy: { createdAt: 'desc' },
      skip: resolvePaginationSkip(query),
      take: query.limit ?? 50,
    });
  }

  async lookup(storeId: string, rawCode: string, user?: CurrentUser) {
    assertStoreAccess(user, storeId);
    const code = rawCode.trim().toUpperCase();
    if (!code) {
      throw new BadRequestException('Gift card code is required');
    }
    const card = await this.prisma.giftCard.findUnique({
      where: { storeId_code: { storeId, code } },
      select: {
        id: true,
        code: true,
        balance: true,
        isActive: true,
        expiresAt: true,
      },
    });
    if (!card) {
      throw new NotFoundException(`Gift card ${code} not found`);
    }
    return {
      id: card.id,
      code: card.code,
      balance: new Decimal(card.balance).toFixed(2),
      isActive: card.isActive,
      expiresAt: card.expiresAt,
      isExpired: Boolean(card.expiresAt && new Date() > card.expiresAt),
    };
  }

  async create(dto: CreateGiftCardDto, user?: CurrentUser) {
    assertStoreAccess(user, dto.storeId);
    const code = dto.code.trim().toUpperCase();
    if (!code) {
      throw new BadRequestException('Gift card code cannot be blank');
    }
    const balance = new Decimal(dto.initialBalance).toDecimalPlaces(2);
    return mutation(this.prisma, (tx) =>
      tx.giftCard.create({
        data: {
          storeId: dto.storeId,
          code,
          initialBalance: balance,
          balance,
          customerId: dto.customerId ?? null,
          expiresAt: dto.expiresAt ? new Date(dto.expiresAt) : null,
          transactions: {
            create: {
              type: GiftCardTransactionType.ISSUE,
              amount: balance,
              note: 'Gift card issued',
            },
          },
        },
        include: { transactions: true },
      }),
    );
  }

  async redeem(dto: RedeemGiftCardDto, user?: CurrentUser) {
    assertStoreAccess(user, dto.storeId);
    const code = dto.code.trim().toUpperCase();
    const amount = new Decimal(dto.amount).toDecimalPlaces(2);

    return mutation(this.prisma, async (tx) => {
      await lockGiftCardByCode(tx, dto.storeId, code);
      const card = await tx.giftCard.findUnique({
        where: { storeId_code: { storeId: dto.storeId, code } },
      });
      if (!card) {
        throw new NotFoundException(`Gift card ${code} not found`);
      }
      const id = dto.redemptionId?.toLowerCase();
      if (id) {
        const prior = await tx.giftCardTransaction.findUnique({
          where: { id },
        });
        if (prior) {
          if (
            prior.giftCardId !== card.id ||
            prior.type !== GiftCardTransactionType.REDEEM ||
            !prior.amount.equals(amount.neg()) ||
            prior.salesOrderId !== (dto.salesOrderId ?? null)
          ) {
            throw new ConflictException('Redemption reference already used');
          }
          return card;
        }
      }
      if (dto.salesOrderId) {
        await tx.salesOrder.findFirstOrThrow({
          where: { id: dto.salesOrderId, storeId: dto.storeId },
          select: { id: true },
        });
      }
      const nextBalance = balanceAfterRedemption(card, amount);
      const updated = await tx.giftCard.update({
        where: { id: card.id },
        data: { balance: nextBalance },
      });
      const entry = {
        giftCardId: card.id,
        salesOrderId: dto.salesOrderId ?? null,
        type: GiftCardTransactionType.REDEEM,
        amount: amount.neg(),
        note: dto.note?.trim() || 'POS redemption',
      };
      if (id) {
        const claim = await tx.giftCardTransaction.createMany({
          data: { ...entry, id },
          skipDuplicates: true,
        });
        if (!claim.count)
          throw new ConflictException('Redemption reference already used');
      } else {
        await tx.giftCardTransaction.create({ data: entry });
      }
      return updated;
    });
  }

  async adjust(id: string, dto: AdjustGiftCardDto, user?: CurrentUser) {
    if (dto.amount === 0) {
      throw new BadRequestException('Adjustment amount must be non-zero');
    }
    const delta = new Decimal(dto.amount).toDecimalPlaces(2);
    return mutation(this.prisma, async (tx) => {
      await lockGiftCard(tx, id);
      const card = await tx.giftCard.findUnique({ where: { id } });
      if (!card) {
        throw new NotFoundException(`Gift card ${id} not found`);
      }
      assertStoreAccess(user, card.storeId);
      const nextBalance = new Decimal(card.balance)
        .add(delta)
        .toDecimalPlaces(2);
      if (nextBalance.lessThan(0)) {
        throw new BadRequestException('Gift card balance cannot be negative');
      }
      const updated = await tx.giftCard.update({
        where: { id: card.id },
        data: { balance: nextBalance },
      });
      await tx.giftCardTransaction.create({
        data: {
          giftCardId: card.id,
          type: delta.greaterThan(0)
            ? GiftCardTransactionType.REFUND_CREDIT
            : GiftCardTransactionType.ADJUSTMENT,
          amount: delta,
          note: dto.note?.trim() || 'Balance adjustment',
        },
      });
      return updated;
    });
  }

  async topUp(id: string, dto: TopUpGiftCardDto, user?: CurrentUser) {
    const amount = new Decimal(dto.amount).toDecimalPlaces(2);
    if (amount.lessThanOrEqualTo(0)) {
      throw new BadRequestException('Top-up amount must be positive');
    }
    return mutation(this.prisma, async (tx) => {
      await lockGiftCard(tx, id);
      const card = await tx.giftCard.findUnique({ where: { id } });
      if (!card) {
        throw new NotFoundException(`Gift card ${id} not found`);
      }
      assertStoreAccess(user, card.storeId);
      if (!card.isActive) {
        throw new BadRequestException('Cannot top up an inactive gift card');
      }
      if (card.expiresAt && new Date() > card.expiresAt) {
        throw new BadRequestException('Cannot top up an expired gift card');
      }
      const nextBalance = new Decimal(card.balance)
        .add(amount)
        .toDecimalPlaces(2);
      const updated = await tx.giftCard.update({
        where: { id: card.id },
        data: { balance: nextBalance },
      });
      await tx.giftCardTransaction.create({
        data: {
          giftCardId: card.id,
          type: GiftCardTransactionType.ISSUE,
          amount,
          note: dto.note?.trim() || 'Gift card top-up',
        },
      });
      return updated;
    });
  }

  async setStatus(id: string, isActive: boolean, user?: CurrentUser) {
    return mutation(this.prisma, async (tx) => {
      const card = await tx.giftCard.findUnique({ where: { id } });
      if (!card) {
        throw new NotFoundException(`Gift card ${id} not found`);
      }
      assertStoreAccess(user, card.storeId);
      return tx.giftCard.update({
        where: { id },
        data: { isActive },
      });
    });
  }
}

function balanceAfterRedemption(
  card: { isActive: boolean; expiresAt: Date | null; balance: Decimal },
  amount: Decimal,
) {
  if (!card.isActive) {
    throw new BadRequestException('Gift card is inactive');
  }
  if (card.expiresAt && new Date() > card.expiresAt) {
    throw new BadRequestException('Gift card has expired');
  }
  const current = new Decimal(card.balance);
  if (current.lessThan(amount)) {
    throw new BadRequestException(
      `Insufficient gift card balance (${current.toFixed(2)})`,
    );
  }
  return current.sub(amount).toDecimalPlaces(2);
}
