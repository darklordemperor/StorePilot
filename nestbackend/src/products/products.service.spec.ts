import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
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
      inventoryStock: {
        groupBy: jest
          .fn()
          .mockResolvedValue([{ productId: 'p-1', _sum: { quantity: 7 } }]),
      },
      product: {
        create: jest.fn().mockResolvedValue(product),
        findMany: jest.fn().mockResolvedValue([product, { id: 'p-2' }]),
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
    ).resolves.toEqual([
      { ...product, stock: 7 },
      { id: 'p-2', stock: 0 },
    ]);
    expect(prisma.inventoryStock.groupBy).toHaveBeenCalledWith({
      by: ['productId'],
      where: { productId: { in: ['p-1', 'p-2'] } },
      _sum: { quantity: true },
    });
    expect(prisma.product.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        include: {
          store: { select: { id: true, name: true, code: true } },
          category: { select: { id: true, name: true } },
        },
      }),
    );
    prisma.product.findMany.mockResolvedValueOnce([]);
    await expect(service.findAll()).resolves.toEqual([]);
    expect(prisma.inventoryStock.groupBy).toHaveBeenCalledTimes(1);
    await expect(service.findOne('p-1')).resolves.toBe(product);
    await expect(service.update('p-1', { price: 6 })).resolves.toBe(product);
  });

  it('counts one invalid row once even if its SKU conflicts twice', async () => {
    const prisma = {
      product: { findMany: jest.fn().mockResolvedValue([{ sku: 'OLD' }]) },
      $transaction: jest.fn(),
    };
    const service = new ProductsService(prisma as unknown as PrismaService);
    const row = { sku: 'OLD', name: 'Tea', price: 1 };
    const preview = await service.importCatalog(
      {
        storeId: 'store',
        dryRun: true,
        rows: [row, row, { ...row, sku: 'NEW' }],
      },
      'owner',
    );
    expect(preview.validCount).toBe(1);
    expect(preview.errorCount).toBe(2);
    expect(prisma.$transaction).not.toHaveBeenCalled();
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

  it('validates and saves product images to disk via uploadImage', async () => {
    const tempRoot = mkdtempSync(join(tmpdir(), 'storepilot-img-'));
    const previousDir = process.env.PRODUCT_UPLOAD_DIR;
    process.env.PRODUCT_UPLOAD_DIR = tempRoot;
    try {
      const saved = { id: 'p-1', imageUrl: '' };
      const count = jest.fn().mockResolvedValue(0);
      const prisma = {
        product: {
          count,
          findUnique: () => Promise.resolve({ ...saved }),
          update: ({ data }: { data: { imageUrl: string } }) =>
            Promise.resolve({ ...Object.assign(saved, data) }),
        },
      };
      const service = new ProductsService(prisma as unknown as PrismaService);

      await expect(
        service.uploadImage('p-1', 'https://cdn.example.com/item.png'),
      ).resolves.toEqual({
        id: 'p-1',
        imageUrl: 'https://cdn.example.com/item.png',
      });

      const uploaded = await service.uploadImage(
        'p-1',
        'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAQAAAADCAIAAAA7ljmRAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAEUlEQVQImWP4z8AARwgWOgcA9TEL9UV+YsgAAAAASUVORK5CYII=',
      );
      expect(uploaded.imageUrl).toMatch(
        /^\/api\/products\/images\/p-1-[a-f0-9-]+-detail\.webp$/,
      );
      const filename = uploaded.imageUrl!.split('/').pop()!;
      const onDisk = (name: string) =>
        existsSync(join(tempRoot, 'products', name));
      expect(onDisk(filename)).toBe(true);

      // With S3 configured, the image goes to the bucket like avatars do.
      const s3 = {
        MEDIA_STORAGE_DRIVER: 's3',
        S3_PUBLIC_BASE_URL: 'https://cdn.example.com',
        S3_ENDPOINT: 'https://s3.test',
        S3_BUCKET: 'media',
        S3_ACCESS_KEY_ID: 'key',
        S3_LOCAL_FALLBACK: 'false',
      };
      const originalEnv = process.env;
      process.env = { ...originalEnv, ...s3 };
      const upload = jest
        .spyOn(global, 'fetch')
        .mockResolvedValue(new Response('', { status: 200 }));
      try {
        // Another product still shows the first image, so it stays.
        count.mockResolvedValueOnce(1);
        const stored = await service.uploadImage(
          'p-1',
          'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAQAAAADCAIAAAA7ljmRAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAEUlEQVQImWP4z8AARwgWOgcA9TEL9UV+YsgAAAAASUVORK5CYII=',
        );
        expect(stored.imageUrl).toMatch(
          /^https:\/\/cdn\.example\.com\/products\/p-1-[a-f0-9-]+-detail\.webp$/,
        );
        expect(upload).toHaveBeenCalledTimes(3);
        expect(onDisk(filename)).toBe(true);

        // A failed delete does not fail the change.
        upload.mockResolvedValueOnce(new Response('', { status: 403 }));
        await service.uploadImage('p-1', 'https://example.com/new.png');
        expect(upload).toHaveBeenLastCalledWith(
          `https://s3.test/media/products/${stored.imageUrl!.split('/').pop()}`,
          expect.objectContaining({ method: 'DELETE' }),
        );
      } finally {
        upload.mockRestore();
        process.env = originalEnv;
      }

      // Only this product's own files are deleted.
      const dir = join(tempRoot, 'products');
      for (const [name, kept] of [
        [filename, false],
        ['p-2-123.png', true],
      ] as const) {
        writeFileSync(join(dir, name), 'png');
        saved.imageUrl = `/api/products/images/${name}`;
        await service.uploadImage('p-1', 'https://example.com/new.png');
        expect(onDisk(name)).toBe(kept);
      }

      await expect(
        service.uploadImage('p-1', 'javascript:alert(1)'),
      ).rejects.toThrow('Product image must be an https:// URL');

      const huge = `data:image/png;base64,${'A'.repeat(3_000_000)}`;
      await expect(service.uploadImage('p-1', huge)).rejects.toThrow(
        'Product image must not exceed 2 MB',
      );
    } finally {
      if (previousDir === undefined) delete process.env.PRODUCT_UPLOAD_DIR;
      else process.env.PRODUCT_UPLOAD_DIR = previousDir;
      rmSync(tempRoot, { recursive: true, force: true });
    }
  });

  it('enforces tenant store scoping on priceHistory and uploadImage', async () => {
    const prisma = {
      product: {
        findUnique: jest.fn().mockResolvedValue({ storeId: 'store-other' }),
        update: jest.fn(),
      },
      productPriceHistory: {
        findMany: jest.fn(),
      },
    };
    const service = new ProductsService(prisma as unknown as PrismaService);
    const manager = {
      userId: 'u-1',
      email: 'm@local',
      role: 'MANAGER',
      storeId: 'store-1',
    } as never;

    await expect(service.priceHistory('p-1', manager)).rejects.toThrow(
      'You do not have access to this store record',
    );
    await expect(
      service.uploadImage('p-1', 'https://cdn.example.com/a.png', manager),
    ).rejects.toThrow('You do not have access to this store record');

    prisma.product.findUnique.mockResolvedValueOnce(null);
    await expect(service.priceHistory('missing-id', manager)).rejects.toThrow(
      'Product not found',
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

    await service.update(
      'p-1',
      { price: 12, cost: 5, priceChangeReason: 'Supplier hike' },
      'u-1',
    );
    expect(prisma.productPriceHistory.create).toHaveBeenCalledWith({
      data: {
        productId: 'p-1',
        oldPrice: 10,
        newPrice: 12,
        oldCost: 4,
        newCost: 5,
        reason: 'Supplier hike',
        actorId: 'u-1',
      },
    });
    expect(await service.priceHistory('p-1')).toEqual([
      { id: 'ph-1', newPrice: 12 },
    ]);
  });

  it('bulk adjusts active product prices and writes price history entries', async () => {
    const tx = {
      product: {
        findMany: jest.fn().mockResolvedValue([
          { id: 'p-1', price: 100, cost: 40 },
          { id: 'p-2', price: 0, cost: 0 },
        ]),
        update: jest.fn().mockResolvedValue({}),
      },
      productPriceHistory: {
        create: jest.fn().mockResolvedValue({}),
      },
    };
    const prisma = {
      $transaction: (op: (client: typeof tx) => unknown) => op(tx),
    };
    const service = new ProductsService(prisma as unknown as PrismaService);

    const res = await service.bulkUpdatePrice(
      {
        storeId: 's-1',
        mode: 'PERCENTAGE',
        delta: 10,
        reason: 'Q4 price review',
      },
      'u-1',
    );
    expect(res).toEqual({ updatedCount: 1, skippedCount: 1 });
    expect(tx.product.update).toHaveBeenCalledWith({
      where: { id: 'p-1' },
      data: { price: 110 },
    });
    expect(tx.productPriceHistory.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          productId: 'p-1',
          oldPrice: 100,
          newPrice: 110,
          reason: 'Q4 price review',
          actorId: 'u-1',
        }) as unknown,
      }),
    );

    await expect(
      service.bulkUpdatePrice({
        storeId: 's-1',
        mode: 'FIXED',
        delta: 0,
        reason: 'No-op',
      }),
    ).rejects.toThrow('Price delta must be a non-zero number');
  });
});
