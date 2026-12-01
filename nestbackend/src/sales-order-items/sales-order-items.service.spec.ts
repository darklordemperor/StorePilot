import { SalesOrderStatus } from '../generated/prisma/enums';
import type { PrismaService } from '../prisma/prisma.service';
import { SalesOrderItemsService } from './sales-order-items.service';

jest.mock('../prisma/prisma.service', () => ({
  PrismaService: class PrismaService {},
}));

describe('SalesOrderItemsService', () => {
  it('rejects archived products before adding a draft line', async () => {
    const tx = {
      $queryRaw: jest.fn(),
      salesOrder: {
        findUniqueOrThrow: jest
          .fn()
          .mockResolvedValue({ status: SalesOrderStatus.DRAFT }),
      },
      product: {
        findUniqueOrThrow: jest
          .fn()
          .mockResolvedValue({ archivedAt: new Date() }),
      },
      salesOrderItem: { create: jest.fn() },
    };
    const prisma = {
      $transaction: (operation: (client: typeof tx) => unknown) =>
        operation(tx),
    };
    const service = new SalesOrderItemsService(
      prisma as unknown as PrismaService,
    );

    await expect(
      service.create(
        {
          salesOrderId: 'order-1',
          productId: 'product-1',
          quantity: 1,
        },
        'user-1',
      ),
    ).rejects.toThrow('Archived products cannot be added to an order');
    expect(tx.salesOrderItem.create).not.toHaveBeenCalled();
  });
});
