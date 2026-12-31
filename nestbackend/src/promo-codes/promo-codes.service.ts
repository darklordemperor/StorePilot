import { cappedDiscount, percentageOf } from '../common/amounts';
import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Decimal } from '@prisma/client/runtime/client';
import { recordPromoCodeActivity } from '../activity/record-activity';
import type { CurrentUser } from '../auth/current-user.decorator';
import { resolvePaginationSkip } from '../common/dto/pagination-query.dto';
import {
  assertStoreAccess,
  resolveTenantStoreId,
} from '../common/tenant-scope';
import { PromoDiscountType } from '../generated/prisma/enums';
import { PrismaService } from '../prisma/prisma.service';
import {
  CreatePromoCodeDto,
  PromoCodeQueryDto,
  UpdatePromoCodeDto,
  ValidatePromoCodeDto,
} from './dto/promo-code.dto';

export function computePromoDiscount(
  promo: {
    id: string;
    code: string;
    type: PromoDiscountType;
    value: Decimal | string | number;
    minOrderAmount: Decimal | string | number;
    maxUses: number | null;
    usedCount: number;
    isActive: boolean;
    startsAt: Date | null;
    expiresAt: Date | null;
  },
  subtotal: Decimal,
  now = new Date(),
): Decimal {
  if (!promo.isActive) {
    throw new BadRequestException('Promo code is inactive');
  }
  if (promo.startsAt && now < promo.startsAt) {
    throw new BadRequestException('Promo code is not active yet');
  }
  if (promo.expiresAt && now > promo.expiresAt) {
    throw new BadRequestException('Promo code has expired');
  }
  if (promo.maxUses !== null && promo.usedCount >= promo.maxUses) {
    throw new BadRequestException('Promo code usage limit reached');
  }
  const minAmount = new Decimal(promo.minOrderAmount);
  if (subtotal.lessThan(minAmount)) {
    throw new BadRequestException(
      `Minimum order amount for ${promo.code} is ${minAmount.toFixed(2)}`,
    );
  }

  return promoDiscountFor(promo, subtotal);
}

/** The discount alone, for an order that already claimed the promo. */
export function promoDiscountFor(
  promo: { type: PromoDiscountType; value: Decimal | string | number },
  subtotal: Decimal,
): Decimal {
  const value = new Decimal(promo.value);
  const discount =
    promo.type === PromoDiscountType.PERCENTAGE
      ? percentageOf(subtotal, value)
      : value;
  return cappedDiscount(subtotal, discount);
}

@Injectable()
export class PromoCodesService {
  constructor(private readonly prisma: PrismaService) {}

  findAll(query: PromoCodeQueryDto, user?: CurrentUser) {
    const storeId = resolveTenantStoreId(user, query.storeId);
    const take = query.limit ?? 50;
    const skip = resolvePaginationSkip(query);
    const search = query.search?.trim();
    const contains = { contains: search, mode: 'insensitive' as const };

    return this.prisma.promoCode.findMany({
      where: {
        storeId,
        personal: false,
        isActive: query.activeOnly ? true : undefined,
        OR: search
          ? [{ code: contains }, { description: contains }]
          : undefined,
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      skip,
      take,
    });
  }

  async create(dto: CreatePromoCodeDto, user?: CurrentUser) {
    assertStoreAccess(user, dto.storeId);
    const code = dto.code.trim().toUpperCase();
    if (!code) {
      throw new BadRequestException('Promo code cannot be blank');
    }
    if (dto.type === PromoDiscountType.PERCENTAGE && dto.value > 100) {
      throw new BadRequestException('Percentage promo cannot exceed 100%');
    }

    const created = await this.prisma.promoCode.create({
      data: {
        storeId: dto.storeId,
        code,
        description: dto.description?.trim() || null,
        type: dto.type,
        value: new Decimal(dto.value).toDecimalPlaces(2),
        minOrderAmount: new Decimal(dto.minOrderAmount ?? 0).toDecimalPlaces(2),
        maxUses: dto.maxUses ?? null,
        isActive: dto.isActive ?? true,
        startsAt: dto.startsAt ? new Date(dto.startsAt) : null,
        expiresAt: dto.expiresAt ? new Date(dto.expiresAt) : null,
      },
    });
    await recordPromoCodeActivity(
      this.prisma,
      'PROMO_CODE_CREATED',
      user?.userId ?? null,
      {
        id: created.id,
        code: created.code,
        storeId: dto.storeId,
        amount: new Decimal(dto.value).toDecimalPlaces(2),
        note: `${dto.type} ${dto.value}`,
      },
    );
    return created;
  }

  async update(id: string, dto: UpdatePromoCodeDto, user?: CurrentUser) {
    const existing = await this.prisma.promoCode.findUnique({ where: { id } });
    if (!existing) {
      throw new NotFoundException(`Promo code ${id} not found`);
    }
    assertStoreAccess(user, existing.storeId);

    if (existing.personal)
      throw new BadRequestException('Campaign codes are immutable');
    const nextType = dto.type ?? existing.type;
    const nextValue = dto.value ?? Number(existing.value);
    if (nextType === PromoDiscountType.PERCENTAGE && nextValue > 100) {
      throw new BadRequestException('Percentage promo cannot exceed 100%');
    }

    const updated = await this.prisma.promoCode.update({
      where: { id },
      data: {
        description:
          dto.description !== undefined
            ? dto.description.trim() || null
            : undefined,
        type: dto.type,
        value:
          dto.value !== undefined
            ? new Decimal(dto.value).toDecimalPlaces(2)
            : undefined,
        minOrderAmount:
          dto.minOrderAmount !== undefined
            ? new Decimal(dto.minOrderAmount).toDecimalPlaces(2)
            : undefined,
        maxUses: dto.maxUses,
        isActive: dto.isActive,
        startsAt: dto.startsAt ? new Date(dto.startsAt) : undefined,
        expiresAt: dto.expiresAt ? new Date(dto.expiresAt) : undefined,
      },
    });
    await recordPromoCodeActivity(
      this.prisma,
      'PROMO_CODE_UPDATED',
      user?.userId ?? null,
      {
        id: existing.id,
        code: existing.code,
        storeId: existing.storeId,
        amount: new Decimal(nextValue).toDecimalPlaces(2),
        note: `${nextType} ${nextValue}`,
      },
    );
    return updated;
  }

  async remove(id: string, user?: CurrentUser) {
    const existing = await this.prisma.promoCode.findUnique({ where: { id } });
    if (!existing) {
      throw new NotFoundException(`Promo code ${id} not found`);
    }
    assertStoreAccess(user, existing.storeId);
    if (existing.personal)
      throw new BadRequestException('Campaign codes are immutable');
    const deleted = await this.prisma.promoCode.delete({ where: { id } });
    await recordPromoCodeActivity(
      this.prisma,
      'PROMO_CODE_DELETED',
      user?.userId ?? null,
      {
        id: existing.id,
        code: existing.code,
        storeId: existing.storeId,
      },
    );
    return deleted;
  }

  async validate(dto: ValidatePromoCodeDto, user?: CurrentUser) {
    assertStoreAccess(user, dto.storeId);
    const code = dto.code.trim().toUpperCase();
    const promo = await this.prisma.promoCode.findUnique({
      where: { storeId_code: { storeId: dto.storeId, code } },
    });
    if (!promo) {
      throw new NotFoundException(`Promo code ${code} not found`);
    }
    const subtotal = new Decimal(dto.subtotal).toDecimalPlaces(2);
    const discountAmount = computePromoDiscount(promo, subtotal);
    return {
      promoCodeId: promo.id,
      code: promo.code,
      type: promo.type,
      value: promo.value,
      discountAmount: discountAmount.toFixed(2),
    };
  }
}
