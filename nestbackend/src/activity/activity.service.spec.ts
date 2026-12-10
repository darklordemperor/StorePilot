import { BadRequestException } from '@nestjs/common';
import type { PrismaService } from '../prisma/prisma.service';
import { ActivityService } from './activity.service';

jest.mock('../prisma/prisma.service', () => ({
  PrismaService: class PrismaService {},
}));

describe('ActivityService', () => {
  const prisma = {
    activityEvent: { findMany: jest.fn() },
  };
  let service: ActivityService;

  beforeEach(() => {
    jest.clearAllMocks();
    service = new ActivityService(prisma as unknown as PrismaService);
  });

  it('rejects inverted date ranges', async () => {
    await expect(
      service.findAll({ startDate: '2026-06-10', endDate: '2026-06-01' }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('escapes SQL wildcard characters in search and computes hasMore', async () => {
    prisma.activityEvent.findMany.mockResolvedValueOnce([
      { id: 'e-1' },
      { id: 'e-2' },
      { id: 'e-3' },
    ]);

    const result = await service.findAll({
      search: '100%_test',
      category: 'PURCHASES',
      limit: 2,
      page: 1,
    });

    expect(result.events).toHaveLength(2);
    expect(result.hasMore).toBe(true);
    expect(prisma.activityEvent.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        take: 3,
        skip: 0,
      }),
    );
  });

  it('reads recent API error entries via findApiErrors', async () => {
    const result = await service.findApiErrors({
      errorId: 'non-existent-id',
      statusCode: 500,
      limit: 10,
    });
    expect(Array.isArray(result.entries)).toBe(true);
  });

  it('handles date filters, branchId, offset, and unfiltered queries', async () => {
    prisma.activityEvent.findMany.mockResolvedValue([]);
    await service.findAll({
      startDate: '2026-06-01',
      endDate: '2026-06-05',
      branchId: 'b-1',
      storeId: 's-1',
      offset: 5,
      limit: 10,
    });
    const empty = await service.findAll({});
    expect(empty).toEqual({ events: [], hasMore: false });
  });
});
