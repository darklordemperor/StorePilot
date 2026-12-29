jest.mock('../prisma/prisma.service', () => ({
  PrismaService: class PrismaService {},
}));

import { Decimal } from '@prisma/client/runtime/client';
import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { Role } from '../generated/prisma/enums';
import { GiftCardsService } from './gift-cards.service';

describe('GiftCardsService', () => {
  const manager = {
    userId: 'u-1',
    email: 'mgr@local',
    role: Role.MANAGER,
    storeId: 's-1',
  };

  function makeService() {
    const tx = {
      $queryRaw: jest.fn(),
      giftCard: {
        findMany: jest.fn(),
        findUnique: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
      },
      giftCardTransaction: {
        createMany: jest.fn(),
        findUnique: jest.fn(),
        create: jest.fn(),
      },
    };
    const prisma = {
      ...tx,
      $transaction: (op: (client: typeof tx) => unknown) => op(tx),
    };
    return { service: new GiftCardsService(prisma as never), tx };
  }

  it('replays a matching redemption without debiting twice and rejects a changed amount', async () => {
    const { service, tx } = makeService();
    const dto = {
      storeId: 's-1',
      code: 'GC-1',
      amount: 5,
      redemptionId: 'CAFFEE00-0000-4000-8000-000000000000',
    };
    const card = { id: 'c', isActive: true, balance: 20 };
    tx.giftCard.findUnique.mockResolvedValue(card);
    tx.giftCardTransaction.createMany.mockResolvedValue({ count: 1 });
    await service.redeem(dto, manager);
    expect(tx.giftCardTransaction.createMany).toHaveBeenCalledWith({
      data: {
        type: 'REDEEM',
        note: 'POS redemption',
        salesOrderId: null,
        id: dto.redemptionId.toLowerCase(),
        giftCardId: 'c',
        amount: new Decimal(-5),
      },
      skipDuplicates: true,
    });
    tx.giftCardTransaction.findUnique.mockResolvedValue({
      giftCardId: 'c',
      type: 'REDEEM',
      amount: new Decimal(-5),
      salesOrderId: null,
    });
    await expect(service.redeem(dto, manager)).resolves.toBe(card);
    await expect(
      service.redeem({ ...dto, amount: 6 }, manager),
    ).rejects.toThrow(ConflictException);
    expect(tx.giftCard.update).toHaveBeenCalledTimes(1);
    expect(tx.giftCardTransaction.createMany).toHaveBeenCalledTimes(1);
  });

  it('issues, redeems, and adjusts gift cards while enforcing balance and expiry rules', async () => {
    const { service, tx } = makeService();
    tx.giftCard.findMany.mockResolvedValue([{ id: 'gc-1' }]);
    expect(await service.findAll({}, manager)).toEqual([{ id: 'gc-1' }]);

    await expect(service.lookup('s-1', '  ', manager)).rejects.toThrow(
      BadRequestException,
    );
    tx.giftCard.findUnique.mockResolvedValueOnce(null);
    await expect(service.lookup('s-1', 'NOPE', manager)).rejects.toThrow(
      NotFoundException,
    );
    tx.giftCard.findUnique.mockResolvedValueOnce({
      id: 'gc-1',
      code: 'GC-1',
      balance: '42.5',
      isActive: true,
      expiresAt: null,
    });
    expect(await service.lookup('s-1', 'gc-1', manager)).toEqual({
      id: 'gc-1',
      code: 'GC-1',
      balance: '42.50',
      isActive: true,
      expiresAt: null,
      isExpired: false,
    });

    await expect(
      service.create(
        { storeId: 's-1', code: '   ', initialBalance: 50 },
        manager,
      ),
    ).rejects.toThrow(BadRequestException);

    tx.giftCard.create.mockResolvedValue({ id: 'gc-1', code: 'GC-1' });
    expect(
      await service.create(
        { storeId: 's-1', code: 'gc-1', initialBalance: 50 },
        manager,
      ),
    ).toEqual({ id: 'gc-1', code: 'GC-1' });

    tx.giftCard.findUnique.mockResolvedValueOnce(null);
    await expect(
      service.redeem({ storeId: 's-1', code: 'NONE', amount: 10 }, manager),
    ).rejects.toThrow(NotFoundException);

    tx.giftCard.findUnique.mockResolvedValueOnce({
      id: 'gc-1',
      storeId: 's-1',
      isActive: false,
      balance: '50',
    });
    await expect(
      service.redeem({ storeId: 's-1', code: 'GC-1', amount: 10 }, manager),
    ).rejects.toThrow(BadRequestException);

    tx.giftCard.findUnique.mockResolvedValueOnce({
      id: 'gc-1',
      storeId: 's-1',
      isActive: true,
      expiresAt: new Date('2020-01-01T00:00:00Z'),
      balance: '50',
    });
    await expect(
      service.redeem({ storeId: 's-1', code: 'GC-1', amount: 10 }, manager),
    ).rejects.toThrow(BadRequestException);

    tx.giftCard.findUnique.mockResolvedValueOnce({
      id: 'gc-1',
      storeId: 's-1',
      isActive: true,
      expiresAt: null,
      balance: '5',
    });
    await expect(
      service.redeem({ storeId: 's-1', code: 'GC-1', amount: 10 }, manager),
    ).rejects.toThrow(BadRequestException);

    tx.giftCard.findUnique.mockResolvedValueOnce({
      id: 'gc-1',
      storeId: 's-1',
      isActive: true,
      expiresAt: null,
      balance: '50',
    });
    tx.giftCard.update.mockResolvedValueOnce({ id: 'gc-1', balance: '35.00' });
    expect(
      await service.redeem(
        { storeId: 's-1', code: 'GC-1', amount: 15 },
        manager,
      ),
    ).toEqual({ id: 'gc-1', balance: '35.00' });

    await expect(
      service.adjust('gc-1', { amount: 0 }, manager),
    ).rejects.toThrow(BadRequestException);
    tx.giftCard.findUnique.mockResolvedValueOnce({
      id: 'gc-1',
      storeId: 's-1',
      balance: '10',
    });
    await expect(
      service.adjust('gc-1', { amount: -20 }, manager),
    ).rejects.toThrow(BadRequestException);

    tx.giftCard.findUnique.mockResolvedValueOnce({
      id: 'gc-1',
      storeId: 's-1',
      balance: '10',
    });
    tx.giftCard.update.mockResolvedValueOnce({ id: 'gc-1', balance: '30.00' });
    expect(
      await service.adjust(
        'gc-1',
        { amount: 20, note: 'Refund credit' },
        manager,
      ),
    ).toEqual({ id: 'gc-1', balance: '30.00' });

    tx.giftCard.findUnique.mockResolvedValueOnce({
      id: 'gc-1',
      storeId: 's-1',
      isActive: false,
      balance: '30',
    });
    await expect(
      service.topUp('gc-1', { amount: 25 }, manager),
    ).rejects.toThrow(BadRequestException);

    tx.giftCard.findUnique.mockResolvedValueOnce({
      id: 'gc-1',
      storeId: 's-1',
      isActive: true,
      expiresAt: null,
      balance: '30',
    });
    tx.giftCard.update.mockResolvedValueOnce({ id: 'gc-1', balance: '55.00' });
    expect(
      await service.topUp('gc-1', { amount: 25, note: 'Cash top-up' }, manager),
    ).toEqual({ id: 'gc-1', balance: '55.00' });
    expect(tx.giftCardTransaction.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          giftCardId: 'gc-1',
          type: 'ISSUE',
          note: 'Cash top-up',
        }) as unknown,
      }),
    );

    tx.giftCard.findUnique.mockResolvedValueOnce({
      id: 'gc-1',
      storeId: 's-1',
      isActive: true,
    });
    tx.giftCard.update.mockResolvedValueOnce({ id: 'gc-1', isActive: false });
    expect(await service.setStatus('gc-1', false, manager)).toEqual({
      id: 'gc-1',
      isActive: false,
    });
  });
});
