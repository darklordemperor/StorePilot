import { ConflictException } from '@nestjs/common';
import type { PrismaService } from '../prisma/prisma.service';
import { SuppliersService } from './suppliers.service';

jest.mock('../prisma/prisma.service', () => ({
  PrismaService: class PrismaService {},
}));

describe('SuppliersService', () => {
  const tx = {
    supplier: {
      findMany: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn(),
      findUniqueOrThrow: jest.fn(),
    },
    store: { findUniqueOrThrow: jest.fn() },
    purchaseOrder: { findFirst: jest.fn() },
    activityEvent: { create: jest.fn() },
  };
  const prisma = {
    ...tx,
    $transaction: (op: (client: typeof tx) => unknown) => op(tx),
  };

  let service: SuppliersService;

  beforeEach(() => {
    jest.clearAllMocks();
    service = new SuppliersService(prisma as unknown as PrismaService);
  });

  it('blocks archiving a supplier with open purchase orders', async () => {
    tx.supplier.updateMany.mockResolvedValueOnce({ count: 1 });
    tx.purchaseOrder.findFirst.mockResolvedValueOnce({ id: 'po-1' });

    await expect(service.remove('sup-1', 'owner-1')).rejects.toBeInstanceOf(
      ConflictException,
    );
  });

  it('archives an idle supplier and records SUPPLIER_ARCHIVED activity', async () => {
    const supplier = {
      id: 'sup-1',
      name: 'Roasters Co',
      storeId: 'store-1',
      archivedAt: new Date(),
    };
    tx.supplier.updateMany.mockResolvedValueOnce({ count: 1 });
    tx.purchaseOrder.findFirst.mockResolvedValueOnce(null);
    tx.supplier.findUniqueOrThrow.mockResolvedValueOnce(supplier);

    const result = await service.remove('sup-1', 'owner-1');

    expect(result).toBe(supplier);
    expect(tx.activityEvent.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        action: 'SUPPLIER_ARCHIVED',
        subjectId: 'sup-1',
        subjectLabel: 'Roasters Co',
      }) as unknown,
    });
  });

  it('lists, creates, and updates suppliers', async () => {
    const supplier = { id: 'sup-1', name: 'Roasters Co', storeId: 'store-1' };
    tx.supplier.findMany.mockResolvedValueOnce([supplier]);
    tx.store.findUniqueOrThrow.mockResolvedValueOnce({ id: 'store-1' });
    tx.supplier.create.mockResolvedValueOnce(supplier);
    tx.supplier.update.mockResolvedValueOnce(supplier);

    await expect(
      service.findAll({
        storeId: 'store-1',
        branchId: 'branch-1',
        search: 'Roast',
        page: 1,
        limit: 10,
      }),
    ).resolves.toEqual([supplier]);
    await expect(
      service.create({ storeId: 'store-1', name: 'Roasters Co' }),
    ).resolves.toBe(supplier);
    await expect(
      service.update('sup-1', { name: 'Roasters Plus' }),
    ).resolves.toBe(supplier);
  });
});
