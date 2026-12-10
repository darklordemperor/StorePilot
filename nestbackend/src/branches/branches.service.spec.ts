import type { PrismaService } from '../prisma/prisma.service';
import { BranchesService } from './branches.service';

jest.mock('../prisma/prisma.service', () => ({
  PrismaService: class PrismaService {},
}));

describe('BranchesService', () => {
  it('returns the existing archive timestamp on repeated removal', async () => {
    const archived = { id: 'branch-1', archivedAt: new Date(0) };
    const tx = {
      branch: {
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
        findUniqueOrThrow: jest.fn().mockResolvedValue(archived),
      },
    };
    const prisma = {
      $transaction: (operation: (client: typeof tx) => unknown) =>
        operation(tx),
    };
    const service = new BranchesService(prisma as unknown as PrismaService);

    await expect(service.remove(archived.id)).resolves.toBe(archived);
    expect(tx.branch.updateMany).toHaveBeenCalledWith({
      where: { id: archived.id, archivedAt: null },
      data: { archivedAt: expect.any(Date) as unknown },
    });
  });

  it('rejects archival when the branch has a purchase awaiting delivery', async () => {
    const tx = {
      branch: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
      purchaseOrder: {
        findFirst: jest.fn().mockResolvedValue({ id: 'purchase-1' }),
      },
    };
    const prisma = {
      $transaction: (operation: (client: typeof tx) => unknown) =>
        operation(tx),
    };
    const service = new BranchesService(prisma as unknown as PrismaService);

    await expect(service.remove('branch-1')).rejects.toThrow(
      'Receive outstanding purchase orders',
    );
  });

  it('creates, lists, finds, and guards store changes on branches with purchase history', async () => {
    const branch = { id: 'branch-1', name: 'Central', storeId: 'store-1' };
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ storeId: 'store-1' }]),
      purchaseOrder: { findFirst: jest.fn().mockResolvedValue({ id: 'po-1' }) },
      branch: {
        create: jest.fn().mockResolvedValue(branch),
        findMany: jest.fn().mockResolvedValue([branch]),
        findUniqueOrThrow: jest.fn().mockResolvedValue(branch),
        update: jest.fn().mockResolvedValue(branch),
      },
    };
    const prisma = {
      ...tx,
      $transaction: (op: (client: typeof tx) => unknown) => op(tx),
    };
    const service = new BranchesService(prisma as unknown as PrismaService);

    await expect(
      service.create({ name: 'Central', storeId: 'store-1' }),
    ).resolves.toBe(branch);
    await expect(service.findAll('store-1')).resolves.toEqual([branch]);
    await expect(service.findOne('branch-1')).resolves.toBe(branch);
    await expect(
      service.update('branch-1', { storeId: 'store-2' }),
    ).rejects.toThrow('cannot change stores');
    await expect(service.update('branch-1', { name: 'Renamed' })).resolves.toBe(
      branch,
    );
  });
});
