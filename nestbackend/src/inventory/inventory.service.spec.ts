import { InventoryDomainService } from './inventory-domain.service';
import { InventoryService } from './inventory.service';
import { PrismaService } from '../prisma/prisma.service';

jest.mock('../prisma/prisma.service', () => ({
  PrismaService: class PrismaService {},
}));

describe('InventoryService reorder rules', () => {
  it('rejects a target at or below the minimum before starting a transaction', () => {
    const transaction = jest.fn();
    const service = new InventoryService(
      { $transaction: transaction } as unknown as PrismaService,
      new InventoryDomainService(),
    );

    expect(() =>
      service.saveReorderRule({
        branchId: 'branch',
        productId: 'product',
        minimum: 10,
        target: 10,
      }),
    ).toThrow('The stock target must exceed the minimum');
    expect(transaction).not.toHaveBeenCalled();
  });

  it('creates, lists, finds, updates, removes balances and saves reorder rules', async () => {
    const balance = { id: 'inv-1', quantity: 10 };
    const rule = { branchId: 'b-1', productId: 'p-1', minimum: 5, target: 20 };
    const tx = {
      $queryRaw: jest.fn(),
      inventoryStock: {
        findMany: jest.fn().mockResolvedValue([balance]),
        findUniqueOrThrow: jest.fn().mockResolvedValue(balance),
      },
      inventoryReorderRule: {
        findMany: jest.fn().mockResolvedValue([rule]),
        upsert: jest.fn().mockResolvedValue(rule),
      },
    };
    const domain = {
      createBalance: jest.fn().mockResolvedValue(balance),
      updateBalance: jest.fn().mockResolvedValue(balance),
      removeBalance: jest.fn().mockResolvedValue(balance),
    };
    const prisma = {
      ...tx,
      $transaction: (op: (client: typeof tx) => unknown) => op(tx),
    };
    const service = new InventoryService(
      prisma as unknown as PrismaService,
      domain as unknown as InventoryDomainService,
    );

    await expect(
      service.create(
        { branchId: 'b-1', productId: 'p-1', quantity: 10 },
        'u-1',
      ),
    ).resolves.toBe(balance);
    await expect(
      service.findAll({
        branchId: 'b-1',
        storeId: 's-1',
        search: 'Coffee',
        page: 1,
        limit: 10,
      }),
    ).resolves.toEqual([balance]);
    await expect(service.findOne('inv-1')).resolves.toBe(balance);
    await expect(
      service.findReorderRules({
        branchId: 'b-1',
        storeId: 's-1',
        search: 'Coffee',
        page: 1,
        limit: 10,
      }),
    ).resolves.toEqual([rule]);

    tx.$queryRaw
      .mockResolvedValueOnce([{ storeId: 's-1' }])
      .mockResolvedValueOnce([{ id: 'p-1' }]);
    await expect(
      service.saveReorderRule({
        branchId: 'b-1',
        productId: 'p-1',
        minimum: 5,
        target: 20,
      }),
    ).resolves.toBe(rule);

    tx.$queryRaw.mockResolvedValueOnce([]);
    await expect(
      service.saveReorderRule({
        branchId: 'b-archived',
        productId: 'p-1',
        minimum: 5,
        target: 20,
      }),
    ).rejects.toThrow('Choose an active branch');

    await expect(service.update('inv-1', {}, 'u-1')).resolves.toBe(balance);
    await expect(
      service.update('inv-1', { quantity: 12 }, 'u-1'),
    ).resolves.toBe(balance);
    await expect(service.remove('inv-1', 'u-1')).resolves.toBe(balance);
  });
});
