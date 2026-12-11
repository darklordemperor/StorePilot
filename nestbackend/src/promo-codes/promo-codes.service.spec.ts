jest.mock('../prisma/prisma.service', () => ({
  PrismaService: class PrismaService {},
}));

import { BadRequestException, NotFoundException } from '@nestjs/common';
import { Decimal } from '@prisma/client/runtime/client';
import { PromoDiscountType, Role } from '../generated/prisma/enums';
import { computePromoDiscount, PromoCodesService } from './promo-codes.service';

describe('PromoCodesService', () => {
  const manager = {
    userId: 'u-1',
    email: 'mgr@storepilot.local',
    role: Role.MANAGER,
    storeId: 's-1',
  };

  function makeService() {
    const prisma = {
      promoCode: {
        findMany: jest.fn(),
        findUnique: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
        delete: jest.fn(),
      },
      activityEvent: {
        create: jest.fn(),
      },
    };
    return { service: new PromoCodesService(prisma as never), prisma };
  }

  it('computes percentage and fixed promo discounts and enforces rules', () => {
    const base = {
      id: 'pc-1',
      code: 'SAVE10',
      type: PromoDiscountType.PERCENTAGE,
      value: '10',
      minOrderAmount: '100',
      maxUses: 5,
      usedCount: 1,
      isActive: true,
      startsAt: null,
      expiresAt: null,
    };

    expect(computePromoDiscount(base, new Decimal(250)).toFixed(2)).toBe(
      '25.00',
    );
    expect(
      computePromoDiscount(
        { ...base, type: PromoDiscountType.FIXED, value: '500' },
        new Decimal(250),
      ).toFixed(2),
    ).toBe('250.00');

    expect(() =>
      computePromoDiscount({ ...base, isActive: false }, new Decimal(250)),
    ).toThrow(BadRequestException);
    expect(() =>
      computePromoDiscount({ ...base, usedCount: 5 }, new Decimal(250)),
    ).toThrow(BadRequestException);
    expect(() => computePromoDiscount(base, new Decimal(50))).toThrow(
      BadRequestException,
    );
    expect(() =>
      computePromoDiscount(
        { ...base, expiresAt: new Date('2020-01-01T00:00:00Z') },
        new Decimal(250),
      ),
    ).toThrow(BadRequestException);
  });

  it('creates, updates, validates, and deletes promo codes', async () => {
    const { service, prisma } = makeService();
    prisma.promoCode.findMany.mockResolvedValue([{ id: 'pc-1' }]);
    expect(await service.findAll({ activeOnly: true }, manager)).toEqual([
      { id: 'pc-1' },
    ]);

    prisma.promoCode.create.mockResolvedValue({ id: 'pc-1', code: 'VIP20' });
    await expect(
      service.create(
        {
          storeId: 's-1',
          code: 'vip20',
          type: PromoDiscountType.PERCENTAGE,
          value: 20,
        },
        manager,
      ),
    ).resolves.toEqual({ id: 'pc-1', code: 'VIP20' });

    await expect(
      service.create(
        {
          storeId: 's-1',
          code: 'BAD',
          type: PromoDiscountType.PERCENTAGE,
          value: 150,
        },
        manager,
      ),
    ).rejects.toThrow(BadRequestException);

    prisma.promoCode.findUnique.mockResolvedValue({
      id: 'pc-1',
      storeId: 's-1',
      code: 'VIP20',
      type: PromoDiscountType.PERCENTAGE,
      value: '20',
      minOrderAmount: '0',
      maxUses: null,
      usedCount: 0,
      isActive: true,
      startsAt: null,
      expiresAt: null,
    });
    const preview = await service.validate(
      { storeId: 's-1', code: 'vip20', subtotal: 200 },
      manager,
    );
    expect(preview.discountAmount).toBe('40.00');

    prisma.promoCode.update.mockResolvedValue({ id: 'pc-1', isActive: false });
    await expect(
      service.update('pc-1', { isActive: false }, manager),
    ).resolves.toEqual({ id: 'pc-1', isActive: false });

    prisma.promoCode.delete.mockResolvedValue({ id: 'pc-1' });
    await expect(service.remove('pc-1', manager)).resolves.toEqual({
      id: 'pc-1',
    });

    prisma.promoCode.findUnique.mockResolvedValue(null);
    await expect(service.remove('missing', manager)).rejects.toThrow(
      NotFoundException,
    );
  });
});
