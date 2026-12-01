import type { PrismaService } from '../prisma/prisma.service';
import { ProductsService } from './products.service';

jest.mock('../prisma/prisma.service', () => ({
  PrismaService: class PrismaService {},
}));

describe('ProductsService', () => {
  it('deactivates and archives a product through its existing removal endpoint', async () => {
    const archived = {
      id: 'product-1',
      archivedAt: new Date(),
      isActive: false,
    };
    const tx = {
      product: {
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        findUniqueOrThrow: jest.fn().mockResolvedValue(archived),
      },
      purchaseOrderLine: {
        fields: { quantity: 'quantity-field-reference' },
        findFirst: jest.fn().mockResolvedValue(null),
      },
    };
    const prisma = {
      $transaction: (operation: (client: typeof tx) => unknown) =>
        operation(tx),
    };
    const service = new ProductsService(prisma as unknown as PrismaService);

    await expect(service.remove(archived.id)).resolves.toBe(archived);
    expect(tx.product.updateMany).toHaveBeenCalledWith({
      where: { id: archived.id, archivedAt: null },
      data: { archivedAt: expect.any(Date) as unknown, isActive: false },
    });
  });
});
