import { BadRequestException, ConflictException } from '@nestjs/common';
import { StockCountStatus } from '../generated/prisma/enums';
import type { InventoryDomainService } from '../inventory/inventory-domain.service';
import type { PrismaService } from '../prisma/prisma.service';
import { StockCountsService } from './stock-counts.service';

jest.mock('../prisma/prisma.service', () => ({
  PrismaService: class PrismaService {},
}));

describe('StockCountsService', () => {
  const tx = {
    $queryRaw: jest.fn(),
    stockCount: {
      findMany: jest.fn(),
      findUniqueOrThrow: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
    },
    activityEvent: { create: jest.fn() },
  };
  const prisma = {
    ...tx,
    $transaction: (op: (client: typeof tx) => unknown) => op(tx),
  };
  const inventory = {
    snapshotStockCount: jest.fn(),
    reconcileStockCount: jest.fn(),
  };

  let service: StockCountsService;

  beforeEach(() => {
    jest.clearAllMocks();
    service = new StockCountsService(
      prisma as unknown as PrismaService,
      inventory as unknown as InventoryDomainService,
    );
  });

  it('rejects submission when not every product in the count is provided', async () => {
    tx.$queryRaw.mockResolvedValueOnce([{ id: 'count-1' }]);
    tx.stockCount.findUniqueOrThrow.mockResolvedValueOnce({
      id: 'count-1',
      status: StockCountStatus.COUNTING,
      items: [
        { productId: 'p-1', expected: 5, counted: null },
        { productId: 'p-2', expected: 3, counted: null },
      ],
    });

    await expect(
      service.submit(
        'count-1',
        { items: [{ productId: 'p-1', counted: 5 }] },
        'staff-1',
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('reconciles a pending count and records STOCK_COUNT_RECONCILED activity', async () => {
    tx.$queryRaw.mockResolvedValueOnce([{ id: 'count-1' }]);
    tx.stockCount.findUniqueOrThrow.mockResolvedValueOnce({
      id: 'count-1',
      branchId: 'branch-1',
      status: StockCountStatus.PENDING_REVIEW,
      reviewReason: null,
      items: [{ productId: 'p-1', expected: 5, counted: 4, movementCount: 1 }],
    });
    tx.stockCount.update.mockResolvedValueOnce({
      id: 'count-1',
      branchId: 'branch-1',
      status: StockCountStatus.RECONCILED,
      reviewReason: 'Broken cup',
      items: [
        {
          productId: 'p-1',
          expected: 5,
          counted: 4,
          product: { name: 'Mug', sku: 'MUG-1' },
        },
      ],
    });

    const result = await service.review(
      'count-1',
      { decision: 'RECONCILE', reason: 'Broken cup' },
      'manager-1',
    );

    expect(inventory.reconcileStockCount).toHaveBeenCalled();
    expect(result.items[0].variance).toBe(-1);
    expect(tx.activityEvent.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        action: 'STOCK_COUNT_RECONCILED',
        subjectId: 'count-1',
        note: 'Broken cup',
      }) as unknown,
    });
  });

  it('rejects reviewing a count that is not pending review', async () => {
    tx.$queryRaw.mockResolvedValueOnce([{ id: 'count-1' }]);
    tx.stockCount.findUniqueOrThrow.mockResolvedValueOnce({
      id: 'count-1',
      status: StockCountStatus.COUNTING,
      reviewReason: null,
      items: [],
    });

    await expect(
      service.review(
        'count-1',
        { decision: 'RECOUNT', reason: 'Verify shelf' },
        'manager-1',
      ),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('lists, opens, and submits stock counts', async () => {
    tx.stockCount.findMany.mockResolvedValueOnce([{ id: 'count-1' }]);
    await expect(
      service.findAll({ search: 'Central', page: 1, limit: 10 }),
    ).resolves.toEqual([{ id: 'count-1' }]);

    inventory.snapshotStockCount.mockResolvedValueOnce([
      { productId: 'p-1', expected: 10, movementCount: 2 },
    ]);
    tx.stockCount.create.mockResolvedValueOnce({
      id: 'count-2',
      branchId: 'branch-1',
      status: StockCountStatus.COUNTING,
      items: [
        {
          productId: 'p-1',
          expected: 10,
          counted: null,
          product: { name: 'Latte', sku: 'L-1' },
        },
      ],
    });
    const opened = await service.open(
      { branchId: 'branch-1', productIds: ['p-1'] },
      'staff-1',
    );
    expect(opened.items[0].variance).toBeNull();

    tx.$queryRaw.mockResolvedValueOnce([{ id: 'count-2' }]);
    tx.stockCount.findUniqueOrThrow.mockResolvedValueOnce({
      id: 'count-2',
      status: StockCountStatus.COUNTING,
      items: [{ productId: 'p-1', expected: 10, counted: null }],
    });
    tx.stockCount.update.mockResolvedValueOnce({
      id: 'count-2',
      status: StockCountStatus.PENDING_REVIEW,
      items: [
        {
          productId: 'p-1',
          expected: 10,
          counted: 9,
          product: { name: 'Latte', sku: 'L-1' },
        },
      ],
    });
    const submitted = await service.submit(
      'count-2',
      { items: [{ productId: 'p-1', counted: 9 }] },
      'staff-1',
    );
    expect(submitted.items[0].variance).toBe(-1);
  });

  it('covers findOne, submit replays/conflicts, review replays, recount, and missing count', async () => {
    tx.stockCount.findMany.mockResolvedValueOnce([]);
    await service.findAll({ storeId: 's-1', branchId: 'b-1', offset: 0 });

    tx.stockCount.findUniqueOrThrow.mockResolvedValueOnce({
      id: 'c-1',
      items: [{ productId: 'p-1', expected: 5, counted: 5 }],
    });
    await expect(service.findOne('c-1')).resolves.toMatchObject({ id: 'c-1' });

    // Missing count
    tx.$queryRaw.mockResolvedValueOnce([]);
    await expect(
      service.submit('missing', { items: [] }, 'u-1'),
    ).rejects.toThrow('Stock count not found');

    // Submit idempotent replay
    tx.$queryRaw.mockResolvedValueOnce([{ id: 'c-1' }]);
    tx.stockCount.findUniqueOrThrow
      .mockResolvedValueOnce({
        id: 'c-1',
        status: StockCountStatus.PENDING_REVIEW,
        items: [{ productId: 'p-1', expected: 5, counted: 4 }],
      })
      .mockResolvedValueOnce({
        id: 'c-1',
        status: StockCountStatus.PENDING_REVIEW,
        items: [{ productId: 'p-1', expected: 5, counted: 4 }],
      });
    await expect(
      service.submit(
        'c-1',
        { items: [{ productId: 'p-1', counted: 4 }] },
        'u-1',
      ),
    ).resolves.toMatchObject({ id: 'c-1' });

    // Submit conflict with different count
    tx.$queryRaw.mockResolvedValueOnce([{ id: 'c-1' }]);
    tx.stockCount.findUniqueOrThrow.mockResolvedValueOnce({
      id: 'c-1',
      status: StockCountStatus.PENDING_REVIEW,
      items: [{ productId: 'p-1', expected: 5, counted: 4 }],
    });
    await expect(
      service.submit(
        'c-1',
        { items: [{ productId: 'p-1', counted: 9 }] },
        'u-1',
      ),
    ).rejects.toBeInstanceOf(ConflictException);

    // Review idempotent replay
    tx.$queryRaw.mockResolvedValueOnce([{ id: 'c-1' }]);
    tx.stockCount.findUniqueOrThrow
      .mockResolvedValueOnce({
        id: 'c-1',
        status: StockCountStatus.RECOUNT_REQUIRED,
        reviewReason: 'Check again',
        items: [],
      })
      .mockResolvedValueOnce({
        id: 'c-1',
        status: StockCountStatus.RECOUNT_REQUIRED,
        reviewReason: 'Check again',
        items: [],
      });
    await expect(
      service.review(
        'c-1',
        { decision: 'RECOUNT', reason: 'Check again' },
        'mgr-1',
      ),
    ).resolves.toMatchObject({ status: StockCountStatus.RECOUNT_REQUIRED });

    // Review RECOUNT decision
    tx.$queryRaw.mockResolvedValueOnce([{ id: 'c-2' }]);
    tx.stockCount.findUniqueOrThrow.mockResolvedValueOnce({
      id: 'c-2',
      branchId: 'b-1',
      status: StockCountStatus.PENDING_REVIEW,
      reviewReason: null,
      items: [{ productId: 'p-1', expected: 5, counted: null }],
    });
    tx.stockCount.update.mockResolvedValueOnce({
      id: 'c-2',
      branchId: 'b-1',
      status: StockCountStatus.RECOUNT_REQUIRED,
      reviewReason: 'Missed shelf',
      items: [{ productId: 'p-1', expected: 5, counted: null }],
    });
    await expect(
      service.review(
        'c-2',
        { decision: 'RECOUNT', reason: 'Missed shelf' },
        'mgr-1',
      ),
    ).resolves.toMatchObject({ status: StockCountStatus.RECOUNT_REQUIRED });

    // Reconcile fails when counted is null
    tx.$queryRaw.mockResolvedValueOnce([{ id: 'c-3' }]);
    tx.stockCount.findUniqueOrThrow.mockResolvedValueOnce({
      id: 'c-3',
      branchId: 'b-1',
      status: StockCountStatus.PENDING_REVIEW,
      reviewReason: null,
      items: [{ productId: 'p-1', expected: 5, counted: null }],
    });
    await expect(
      service.review(
        'c-3',
        { decision: 'RECONCILE', reason: 'Approve' },
        'mgr-1',
      ),
    ).rejects.toBeInstanceOf(ConflictException);
  });
});
