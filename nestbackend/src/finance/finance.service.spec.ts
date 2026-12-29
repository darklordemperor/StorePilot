jest.mock('../prisma/prisma.service', () => ({ PrismaService: class {} }));

import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { FinanceController } from './finance.controller';
import { FinanceService } from './finance.service';

const actor = {
  userId: 'manager',
  role: 'MANAGER',
  storeId: 's',
  email: 'm@local',
};
const input = { version: 3, note: '  checked receipt  ' };

function setup() {
  const db = {
    store: {
      findUnique: jest.fn().mockResolvedValue({ timezone: 'Asia/Bangkok' }),
    },
    financeScan: { findUnique: jest.fn().mockResolvedValue(null) },
    financeFinding: {
      findMany: jest.fn(),
      findFirst: jest.fn(),
      updateMany: jest.fn(),
    },
    financeReview: { create: jest.fn() },
  };
  const prisma = {
    ...db,
    $transaction: (op: Promise<unknown>[] | ((tx: typeof db) => unknown)) =>
      Array.isArray(op) ? Promise.all(op) : op(db),
  };
  const api = new FinanceController(new FinanceService(prisma as never));
  return { api, ...db };
}

describe('Finance investigations', () => {
  it('uses the store day, branch and one extra row for pagination', async () => {
    const { api, financeFinding } = setup();
    financeFinding.findMany.mockResolvedValue([{ id: 'a' }, { id: 'b' }]);
    await expect(
      api.list(
        {
          branchId: 'b',
          startDate: '2026-12-01',
          endDate: '2026-12-01',
          limit: 1,
          page: 2,
        },
        actor,
      ),
    ).resolves.toEqual({ scan: null, items: [{ id: 'a' }], hasNext: true });
    expect(financeFinding.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          storeId: 's',
          branchId: 'b',
          lastSeen: {
            gte: new Date('2026-11-30T17:00:00Z'),
            lt: new Date('2026-12-01T17:00:00Z'),
          },
        },
        skip: 1,
        take: 2,
      }),
    );
  });

  it('rejects cross-store reads, missing scope and reversed dates before listing', async () => {
    const { api, financeFinding } = setup();
    await expect(api.list({ storeId: 'other' }, actor)).rejects.toThrow(
      ForbiddenException,
    );
    await expect(
      api.list({}, { ...actor, role: 'OWNER', storeId: undefined }),
    ).rejects.toThrow(BadRequestException);
    await expect(
      api.list({ startDate: '2026-12-02', endDate: '2026-12-01' }, actor),
    ).rejects.toThrow(BadRequestException);
    expect(financeFinding.findMany).not.toHaveBeenCalled();
  });

  it('pages review history within a single finding', async () => {
    const { api, financeFinding } = setup();
    financeFinding.findFirst.mockResolvedValue({
      id: 'f',
      reviews: [{ version: 2 }, { version: 1 }],
    });
    await expect(
      api.detail('f', { limit: 1, cursor: 'last' }, actor),
    ).resolves.toEqual({
      id: 'f',
      reviews: [{ version: 2 }],
      hasNext: true,
    });
    expect(financeFinding.findFirst).toHaveBeenCalledWith({
      where: { id: 'f', storeId: 's' },
      include: {
        reviews: {
          orderBy: { version: 'desc' },
          take: 2,
          skip: 1,
          cursor: { id: 'last' },
        },
      },
    });
  });

  it('does not expose or review a missing finding', async () => {
    const { api, financeFinding } = setup();
    financeFinding.findFirst.mockResolvedValue(null);
    await expect(api.detail('f', {}, actor)).rejects.toThrow(NotFoundException);
    await expect(api.review('f', {}, input, actor)).rejects.toThrow(
      NotFoundException,
    );
    expect(financeFinding.updateMany).not.toHaveBeenCalled();
  });

  it('captures the evidence once and rejects a stale review', async () => {
    const { api, financeFinding, financeReview } = setup();
    const evidence = { expected: '12.20', actual: '12.30' };
    financeFinding.findFirst.mockResolvedValue(evidence);
    financeFinding.updateMany
      .mockResolvedValueOnce({ count: 1 })
      .mockResolvedValue({ count: 0 });
    await api.review('f', {}, input, actor);
    expect(financeFinding.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          storeId: 's',
          id: 'f',
          version: 3,
          reviewedAt: null,
          clearedAt: null,
        },
      }),
    );
    expect(financeReview.create).toHaveBeenCalledWith({
      data: {
        findingId: 'f',
        actorId: 'manager',
        version: 3,
        note: 'checked receipt',
        ...evidence,
      },
    });
    await expect(api.review('f', {}, input, actor)).rejects.toThrow(
      ConflictException,
    );
    expect(financeReview.create).toHaveBeenCalledTimes(1);
  });
});
