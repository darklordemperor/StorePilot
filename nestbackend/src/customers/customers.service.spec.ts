import { BadRequestException } from '@nestjs/common';
import { Decimal } from '@prisma/client/runtime/client';
import type { PrismaService } from '../prisma/prisma.service';
import { CustomersService } from './customers.service';

jest.mock('../prisma/prisma.service', () => ({
  PrismaService: class PrismaService {},
}));
jest.mock('./customer-directory', () => ({
  findCustomerDirectory: jest.fn().mockResolvedValue({ items: [], total: 0 }),
}));

describe('CustomersService', () => {
  const tx = {
    customer: {
      create: jest.fn(),
      createMany: jest.fn(),
      findMany: jest.fn(),
      findUniqueOrThrow: jest.fn(),
      update: jest.fn(),
      delete: jest.fn(),
    },
    customerSegment: {
      findMany: jest.fn(),
      findUniqueOrThrow: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      delete: jest.fn(),
    },
    salesOrder: {
      findMany: jest.fn(),
      groupBy: jest.fn(),
    },
    $queryRaw: jest.fn(),
    customerPointEntry: {
      aggregate: jest.fn(),
      findMany: jest.fn(),
      create: jest.fn(),
    },
    activityEvent: {
      create: jest.fn(),
    },
    store: { findUniqueOrThrow: jest.fn() },
  };
  const prisma = {
    ...tx,
    $transaction: (op: (client: typeof tx) => unknown) => op(tx),
  };
  let service: CustomersService;

  beforeEach(() => {
    jest.clearAllMocks();
    service = new CustomersService(prisma as unknown as PrismaService);
  });

  it('filters customers by storeId, search, and pagination', async () => {
    prisma.customer.findMany.mockResolvedValue([]);

    await service.findAll({
      storeId: 'store-1',
      search: 'Alice',
      page: 2,
      limit: 10,
    });
    await service.findAll({});

    expect(prisma.customer.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          storeId: 'store-1',
        }) as unknown,
        skip: 10,
        take: 10,
      }),
    );
  });

  it('lists store-specific customer segments and validates directory segment store', async () => {
    const segments = [{ id: 'seg-1', name: 'VIP', storeId: 'store-1' }];
    prisma.customerSegment.findMany.mockResolvedValueOnce(segments);
    await expect(service.segments({ storeId: 'store-1' })).resolves.toBe(
      segments,
    );

    prisma.customerSegment.findUniqueOrThrow.mockResolvedValueOnce({
      id: 'seg-1',
      storeId: 'store-2',
    });
    await expect(
      service.directory({ storeId: 'store-1', segmentId: 'seg-1' }),
    ).rejects.toBeInstanceOf(BadRequestException);

    prisma.customerSegment.findUniqueOrThrow.mockResolvedValueOnce({
      id: 'seg-1',
      storeId: 'store-1',
    });
    await expect(
      service.directory({ storeId: 'store-1', segmentId: 'seg-1' }),
    ).resolves.toEqual({ items: [], total: 0 });
  });

  it('creates, finds, updates, deletes customers/segments, and loads purchase history', async () => {
    const customer = {
      id: 'c-1',
      name: 'Alice',
      storeId: 'store-1',
      store: { name: 'Main' },
    };
    const segment = { id: 'seg-1', name: 'VIP', storeId: 'store-1' };
    prisma.customer.create.mockResolvedValueOnce(customer);
    prisma.customer.findUniqueOrThrow.mockResolvedValue(customer);
    prisma.customer.update.mockResolvedValueOnce(customer);
    prisma.customer.delete.mockResolvedValueOnce(customer);
    prisma.store.findUniqueOrThrow.mockResolvedValueOnce({ id: 'store-1' });
    prisma.customerSegment.create.mockResolvedValueOnce(segment);
    prisma.customerSegment.update.mockResolvedValueOnce(segment);
    prisma.customerSegment.delete.mockResolvedValueOnce(segment);

    await expect(
      service.create({ name: 'Alice', storeId: 'store-1' }),
    ).resolves.toBe(customer);
    await expect(service.findOne('c-1')).resolves.toBe(customer);
    await expect(service.update('c-1', { name: 'Alice B' })).resolves.toBe(
      customer,
    );
    await expect(service.remove('c-1')).resolves.toBe(customer);
    await expect(
      service.createSegment({
        storeId: 'store-1',
        name: 'VIP',
        minimumPurchases: 3,
        minimumNetSpend: 100,
      }),
    ).resolves.toBe(segment);
    await expect(
      service.replaceSegment('seg-1', {
        name: 'VIP+',
        minimumPurchases: 5,
        minimumNetSpend: 200,
      }),
    ).resolves.toBe(segment);
    await expect(service.removeSegment('seg-1')).resolves.toBe(segment);

    tx.salesOrder.findMany.mockResolvedValueOnce([]);
    tx.salesOrder.groupBy.mockResolvedValueOnce([
      {
        status: 'COMPLETED',
        _count: { _all: 2 },
        _sum: {
          totalAmount: new Decimal('100.00'),
          refundedAmount: new Decimal('20.00'),
        },
      },
    ]);
    const history = await service.purchases('c-1', { page: 1, limit: 10 });
    expect(history.netSpend).toBe('80.00');
    expect(history.total).toBe(2);
    expect(history.purchases).toBe(2);

    tx.salesOrder.findMany.mockResolvedValueOnce([]);
    tx.salesOrder.groupBy.mockResolvedValueOnce([]);
    const emptyHistory = await service.purchases('c-1', {});
    expect(emptyHistory.netSpend).toBe('0.00');
  });

  it('reads customer loyalty points and validates manual adjustments', async () => {
    prisma.customer.findUniqueOrThrow.mockResolvedValue({
      id: 'c-1',
      name: 'Alice',
      storeId: 'store-1',
    });
    prisma.customerPointEntry.aggregate.mockResolvedValueOnce({
      _sum: { points: 120 },
    });
    prisma.customerPointEntry.findMany.mockResolvedValueOnce([
      { id: 'pt-1', points: 120 },
    ]);

    const summary = await service.points('c-1');
    expect(summary.balance).toBe(120);
    expect(summary.entries).toHaveLength(1);

    await expect(
      service.adjustPoints('c-1', { points: 0 }),
    ).rejects.toBeInstanceOf(BadRequestException);

    prisma.customerPointEntry.aggregate.mockResolvedValueOnce({
      _sum: { points: 10 },
    });
    await expect(
      service.adjustPoints('c-1', { points: -25 }),
    ).rejects.toBeInstanceOf(BadRequestException);

    prisma.customerPointEntry.create.mockResolvedValueOnce({
      id: 'pt-2',
      points: 50,
    });
    await expect(
      service.adjustPoints('c-1', { points: 50, note: 'Promo bonus' }, 'u-1'),
    ).resolves.toEqual({ id: 'pt-2', points: 50 });
    expect(tx.activityEvent.create).toHaveBeenCalledWith({
      data: {
        action: 'LOYALTY_POINTS_ADJUSTED',
        actorId: 'u-1',
        subjectId: 'c-1',
        subjectLabel: 'Alice',
        storeId: 'store-1',
        quantity: 50,
        note: 'Promo bonus',
      },
    });
  });

  it('imports customers in dry-run and commit modes', async () => {
    const preview = await service.importCustomers({
      storeId: 'store-1',
      dryRun: true,
      rows: [
        { name: '   ' },
        { name: 'Alice Cafe', email: 'alice@example.com' },
      ],
    });
    expect(preview.errorCount).toBe(1);
    expect(preview.validCount).toBe(1);
    expect(preview.createdCount).toBe(0);

    prisma.customer.createMany.mockResolvedValueOnce({ count: 1 });
    const committed = await service.importCustomers({
      storeId: 'store-1',
      dryRun: false,
      rows: [{ name: 'Alice Cafe', email: 'alice@example.com' }],
    });
    expect(committed.createdCount).toBe(1);
  });
});
