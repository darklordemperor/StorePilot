import type { PrismaService } from '../prisma/prisma.service';
import { ProductsService } from './products.service';

jest.mock('../prisma/prisma.service', () => ({
  PrismaService: class PrismaService {},
}));

describe('ProductsService', () => {
  it('deactivates and archives a product through its existing removal endpoint', async () => {
    const archived = {
      id: 'product-1',
      name: 'Coffee',
      storeId: 'store-1',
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
      activityEvent: {
        create: jest.fn().mockResolvedValue({ id: 'event-1' }),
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

  it('creates, lists, finds, and updates products', async () => {
    const product = { id: 'p-1', name: 'Latte', sku: 'LAT-1', storeId: 's-1' };
    const prisma = {
      product: {
        create: jest.fn().mockResolvedValue(product),
        findMany: jest.fn().mockResolvedValue([product]),
        findUniqueOrThrow: jest.fn().mockResolvedValue(product),
        update: jest.fn().mockResolvedValue(product),
      },
    };
    const service = new ProductsService(prisma as unknown as PrismaService);

    await expect(
      service.create({ name: 'Latte', sku: 'LAT-1', price: 5, storeId: 's-1' }),
    ).resolves.toBe(product);
    await expect(
      service.findAll({ storeId: 's-1', search: 'Latte', page: 1, limit: 10 }),
    ).resolves.toEqual([product]);
    await expect(service.findOne('p-1')).resolves.toBe(product);
    await expect(service.update('p-1', { price: 6 })).resolves.toBe(product);
  });

  it('validates dry-run CSV import duplicates and imports valid rows transactionally', async () => {
    const tx = {
      branch: { findFirst: jest.fn().mockResolvedValue({ id: 'b-1' }) },
      product: {
        findMany: jest.fn().mockResolvedValueOnce([{ sku: 'EXIST-1' }]),
        create: jest.fn().mockResolvedValue({ id: 'new-p' }),
      },
      category: {
        findMany: jest.fn().mockResolvedValue([]),
        create: jest.fn().mockResolvedValue({ id: 'cat-1', name: 'Coffee' }),
      },
    };
    const prisma = {
      ...tx,
      $transaction: (op: (client: typeof tx) => unknown) => op(tx),
    };
    const inventoryDomain = { createBalance: jest.fn() };
    const service = new ProductsService(
      prisma as unknown as PrismaService,
      inventoryDomain as never,
    );

    const preview = await service.importCatalog(
      {
        storeId: 's-1',
        dryRun: true,
        rows: [
          { sku: 'EXIST-1', name: 'Old', price: 10 },
          { sku: 'DUP-1', name: 'A', price: 5 },
          { sku: 'DUP-1', name: 'B', price: 6 },
        ],
      },
      'u-1',
    );
    expect(preview.errorCount).toBe(2);
    expect(preview.createdCount).toBe(0);

    tx.product.findMany.mockResolvedValueOnce([]);
    const imported = await service.importCatalog(
      {
        storeId: 's-1',
        branchId: 'b-1',
        dryRun: false,
        rows: [
          {
            sku: 'NEW-1',
            name: 'Mocha',
            price: 6.5,
            cost: 2.5,
            categoryName: 'Coffee',
            openingStock: 12,
          },
        ],
      },
      'u-1',
    );
    expect(imported.createdCount).toBe(1);
    expect(inventoryDomain.createBalance).toHaveBeenCalled();
  });
});

describe('ProductsService variants and bundles', () => {
  it('validates bundle components on create and update', async () => {
    const prisma = {
      product: {
        create: jest.fn().mockResolvedValue({ id: 'bundle-1', isBundle: true }),
        update: jest.fn().mockResolvedValue({ id: 'bundle-1', isBundle: true }),
      },
    };
    const service = new ProductsService(prisma as unknown as PrismaService);

    expect(() =>
      service.create({
        name: 'Dup Bundle',
        sku: 'BND-DUP',
        price: 10,
        storeId: 's-1',
        bundleComponents: [
          { componentProductId: 'p-1', quantity: 1 },
          { componentProductId: 'p-1', quantity: 2 },
        ],
      }),
    ).toThrow('Bundle components must not contain duplicate products');

    await expect(
      service.create({
        name: 'Combo',
        sku: 'BND-1',
        price: 12,
        storeId: 's-1',
        bundleComponents: [{ componentProductId: 'p-1', quantity: 2 }],
      }),
    ).resolves.toEqual({ id: 'bundle-1', isBundle: true });

    await expect(
      service.update('bundle-1', {
        bundleComponents: [{ componentProductId: 'bundle-1', quantity: 1 }],
      }),
    ).rejects.toThrow('A bundle cannot include itself');

    await expect(
      service.update('bundle-1', {
        bundleComponents: [{ componentProductId: 'p-2', quantity: 1 }],
      }),
    ).resolves.toEqual({ id: 'bundle-1', isBundle: true });
  });

  it('validates and saves product images via uploadImage', async () => {
    const prisma = {
      product: {
        update: jest.fn().mockResolvedValue({
          id: 'p-1',
          imageUrl: 'https://cdn.example.com/item.png',
        }),
      },
    };
    const service = new ProductsService(prisma as unknown as PrismaService);

    await expect(
      service.uploadImage('p-1', 'https://cdn.example.com/item.png'),
    ).resolves.toEqual({
      id: 'p-1',
      imageUrl: 'https://cdn.example.com/item.png',
    });

    await expect(
      service.uploadImage('p-1', 'data:image/png;base64,iVBORw0KGgo='),
    ).resolves.toBeDefined();

    expect(() => service.uploadImage('p-1', 'javascript:alert(1)')).toThrow(
      'Product image must be an https:// URL',
    );

    const huge = `data:image/png;base64,${'A'.repeat(3_000_000)}`;
    expect(() => service.uploadImage('p-1', huge)).toThrow(
      'Product image must not exceed 2 MB',
    );
  });

  it('records and lists price history when product price or cost changes', async () => {
    const prisma = {
      product: {
        findUnique: jest.fn().mockResolvedValue({ price: 10, cost: 4 }),
        update: jest.fn().mockResolvedValue({ id: 'p-1', price: 12, cost: 5 }),
      },
      productPriceHistory: {
        create: jest.fn().mockResolvedValue({ id: 'ph-1' }),
        findMany: jest.fn().mockResolvedValue([{ id: 'ph-1', newPrice: 12 }]),
      },
    };
    const service = new ProductsService(prisma as unknown as PrismaService);

    await service.update('p-1', { price: 12, cost: 5 }, 'u-1');
    expect(prisma.productPriceHistory.create).toHaveBeenCalledWith({
      data: {
        productId: 'p-1',
        oldPrice: 10,
        newPrice: 12,
        oldCost: 4,
        newCost: 5,
        reason: 'Manual catalog update',
        actorId: 'u-1',
      },
    });
    expect(await service.priceHistory('p-1')).toEqual([
      { id: 'ph-1', newPrice: 12 },
    ]);
  });
});
