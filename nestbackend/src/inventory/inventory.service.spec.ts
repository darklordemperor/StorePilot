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
});
