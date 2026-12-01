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
});
