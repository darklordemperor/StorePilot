jest.mock('../prisma/prisma.service', () => ({
  PrismaService: class PrismaService {},
}));

import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import {
  CashShiftMovementType,
  CashShiftStatus,
  PaymentMethod,
  Role,
} from '../generated/prisma/enums';
import { CashShiftsService } from './cash-shifts.service';

describe('CashShiftsService', () => {
  const sale = (totalAmount: string, extra = {}) => ({
    paymentMethod: PaymentMethod.CASH,
    discountAmount: '0',
    taxAmount: '0',
    totalAmount,
    refundedAmount: '0',
    completedAt: new Date('2026-12-06T09:00:00Z'),
    cancelledAt: null,
    payments: [],
    refunds: [],
    ...extra,
  });

  const actor = {
    userId: 'u-1',
    email: 'manager@storepilot.local',
    role: Role.MANAGER,
    storeId: 's-1',
  };

  function makeService() {
    const tx = {
      $executeRaw: jest.fn(),
      branch: { findUnique: jest.fn() },
      cashShift: {
        findFirst: jest.fn(),
        findUnique: jest.fn(),
        findUniqueOrThrow: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
        updateMany: jest.fn(),
      },
      cashShiftMovement: { create: jest.fn() },
      salesOrder: { findMany: jest.fn() },
      activityEvent: { create: jest.fn() },
    };
    const prisma = {
      cashShift: { findMany: jest.fn(), findUnique: jest.fn() },
      salesOrder: { findMany: jest.fn() },
      $transaction: jest.fn((cb: (t: typeof tx) => unknown) => cb(tx)),
    };
    // Each write reads the shift again once it has the lock.
    tx.cashShift.findUniqueOrThrow.mockImplementation(
      (args: unknown): unknown => tx.cashShift.findUnique(args),
    );
    return {
      service: new CashShiftsService(prisma as never),
      prisma,
      tx,
    };
  }

  describe('review', () => {
    const closed = {
      id: 'cs-1',
      branchId: 'b-1',
      status: CashShiftStatus.CLOSED,
      variance: '-20.00',
      branch: { name: 'Main', storeId: 's-1' },
    };

    it('records who looked into cash that did not match, once', async () => {
      const { service, tx } = makeService();
      tx.cashShift.findUnique.mockResolvedValue(closed);
      tx.cashShift.updateMany
        .mockResolvedValueOnce({ count: 1 })
        .mockResolvedValueOnce({ count: 0 });

      await service.review('cs-1', { note: ' Wrong change ' }, actor);
      await service.review('cs-1', {}, actor);

      expect(tx.cashShift.updateMany).toHaveBeenNthCalledWith(1, {
        where: { id: 'cs-1', reviewedAt: null },
        data: {
          reviewedAt: expect.any(Date) as Date,
          reviewedById: 'u-1',
          reviewNote: 'Wrong change',
        },
      });
      expect(tx.activityEvent.create).toHaveBeenCalledTimes(1);
    });

    it.each([
      ['an open shift', { status: CashShiftStatus.OPEN }, 'Close the cash'],
      ['cash that matched', { variance: '0.00' }, 'matched'],
      [
        'a shift of another store',
        { branch: { name: 'Main', storeId: 's-2' } },
        'do not have access',
      ],
    ])('refuses %s', async (_name, extra, message) => {
      const { service, tx } = makeService();
      tx.cashShift.findUnique.mockResolvedValue({ ...closed, ...extra });
      await expect(service.review('cs-1', {}, actor)).rejects.toThrow(message);
      expect(tx.cashShift.updateMany).not.toHaveBeenCalled();
    });
  });

  it('lists shifts scoped to the user tenant store', async () => {
    const { service, prisma } = makeService();
    prisma.cashShift.findMany.mockResolvedValue([{ id: 'cs-1' }]);

    const rows: unknown = await service.findAll({}, actor);

    expect(rows).toEqual([{ id: 'cs-1' }]);
    const findArgs = (
      prisma.cashShift.findMany.mock.calls as unknown[][]
    )[0]?.[0] as {
      where?: { branch?: { storeId?: string } };
    };
    expect(findArgs.where?.branch).toEqual({ storeId: 's-1' });
  });

  it('opens a cash shift and records activity', async () => {
    const { service, tx } = makeService();
    tx.branch.findUnique.mockResolvedValue({
      id: 'b-1',
      name: 'Main',
      storeId: 's-1',
      archivedAt: null,
    });
    tx.cashShift.findFirst.mockResolvedValue(null);
    tx.cashShift.create.mockResolvedValue({
      id: 'cs-1',
      branchId: 'b-1',
      openingFloat: '1000.00',
      note: 'Morning',
    });

    const shift = (await service.open(
      { branchId: 'b-1', openingFloat: 1000, note: 'Morning' },
      actor,
    )) as { id: string };

    expect(shift.id).toBe('cs-1');
    const openAct = (
      tx.activityEvent.create.mock.calls as unknown[][]
    )[0]?.[0] as {
      data?: { action?: string };
    };
    expect(openAct.data?.action).toBe('CASH_SHIFT_OPENED');
  });

  it('rejects opening when branch is missing or already has an open shift', async () => {
    const { service, tx } = makeService();
    tx.branch.findUnique.mockResolvedValue(null);
    await expect(
      service.open({ branchId: 'missing', openingFloat: 500 }, actor),
    ).rejects.toThrow(NotFoundException);

    tx.branch.findUnique.mockResolvedValue({
      id: 'b-1',
      name: 'Main',
      storeId: 's-1',
      archivedAt: null,
    });
    tx.cashShift.findFirst.mockResolvedValue({ id: 'cs-open' });
    await expect(
      service.open({ branchId: 'b-1', openingFloat: 500 }, actor),
    ).rejects.toThrow(ConflictException);
  });

  it('closes an open shift, computes expected cash and variance', async () => {
    const { service, tx } = makeService();
    tx.cashShift.findUnique.mockResolvedValue({
      id: 'cs-1',
      branchId: 'b-1',
      status: CashShiftStatus.OPEN,
      openingFloat: '1000.00',
      openedAt: new Date('2026-12-06T08:00:00Z'),
      note: null,
      branch: { id: 'b-1', name: 'Main', storeId: 's-1' },
    });
    tx.salesOrder.findMany.mockResolvedValue([
      sale('500.00'),
      sale('300.00', {
        refundedAmount: '100.00',
        refunds: [
          { amount: '100.00', toGiftCard: false, createdAt: new Date() },
        ],
      }),
    ]);
    tx.cashShift.update.mockImplementation(
      ({ data }: { data: Record<string, unknown> }) => ({
        id: 'cs-1',
        ...data,
      }),
    );

    const closed = (await service.close(
      'cs-1',
      { countedCash: 1690 },
      actor,
    )) as {
      status: CashShiftStatus;
      expectedCash: unknown;
      variance: unknown;
    };

    expect(closed.status).toBe(CashShiftStatus.CLOSED);
    expect(String(closed.expectedCash)).toBe('1700');
    expect(String(closed.variance)).toBe('-10');
    const closeAct = (
      tx.activityEvent.create.mock.calls as unknown[][]
    )[0]?.[0] as {
      data?: { action?: string };
    };
    expect(closeAct.data?.action).toBe('CASH_SHIFT_CLOSED');
  });

  it('rejects closing missing or already closed shifts', async () => {
    const { service, tx } = makeService();
    tx.cashShift.findUnique.mockResolvedValue(null);
    await expect(
      service.close('missing', { countedCash: 100 }, actor),
    ).rejects.toThrow(NotFoundException);

    tx.cashShift.findUnique.mockResolvedValue({
      id: 'cs-1',
      branchId: 'b-1',
      status: CashShiftStatus.CLOSED,
      branch: { id: 'b-1', name: 'Main', storeId: 's-1' },
    });
    await expect(
      service.close('cs-1', { countedCash: 100 }, actor),
    ).rejects.toThrow(BadRequestException);
  });

  it('records drawer movements on open shifts and builds Z-Report breakdown', async () => {
    const { service, prisma, tx } = makeService();
    tx.cashShift.findUnique.mockResolvedValue({
      id: 'cs-1',
      status: CashShiftStatus.OPEN,
      branch: { storeId: 's-1' },
    });
    tx.cashShiftMovement.create.mockResolvedValue({
      id: 'mv-1',
      type: CashShiftMovementType.SAFE_DROP,
      amount: '200.00',
    });

    const mv = (await service.addMovement(
      'cs-1',
      { type: CashShiftMovementType.SAFE_DROP, amount: 200, reason: 'Safe' },
      actor,
    )) as { id: string };
    expect(mv.id).toBe('mv-1');

    prisma.cashShift.findUnique.mockResolvedValue({
      id: 'cs-1',
      branchId: 'b-1',
      status: CashShiftStatus.CLOSED,
      openedAt: new Date('2026-12-06T08:00:00Z'),
      closedAt: new Date('2026-12-06T18:00:00Z'),
      branch: { id: 'b-1', name: 'Main', storeId: 's-1' },
      movements: [],
    });
    prisma.salesOrder.findMany.mockResolvedValue([
      sale('96.3', { discountAmount: '10', taxAmount: '6.3' }),
      sale('214', {
        paymentMethod: PaymentMethod.QR,
        taxAmount: '14',
        refundedAmount: '14',
        refunds: [
          {
            amount: '14',
            toGiftCard: false,
            createdAt: new Date('2026-12-06T10:00:00Z'),
          },
        ],
      }),
    ]);

    const report = await service.zReport('cs-1', actor);
    expect(report.orderCount).toBe(2);
    expect(report.grossSales).toBe('310.30');
    expect(report.totalRefunds).toBe('14.00');
    expect(report.netSales).toBe('296.30');
    expect(report.paymentBreakdown.CASH).toBe('96.30');
    expect(report.paymentBreakdown.QR).toBe('200.00');
  });
});
