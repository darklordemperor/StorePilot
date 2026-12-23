import { randomUUID } from 'node:crypto';
import type { INestApplicationContext } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AppModule } from '../src/app.module';
import { InventoryService } from '../src/inventory/inventory.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { ProductsService } from '../src/products/products.service';

const databaseUrl = process.env.STOREPILOT_TEST_DATABASE_URL;

describe('Stock and product lists', () => {
  let app: INestApplicationContext;
  let prisma: PrismaService;
  let storeId: string;
  let branchId: string;
  const ids: Record<string, string> = {};

  beforeAll(async () => {
    if (!databaseUrl || !new URL(databaseUrl).pathname.endsWith('_test')) {
      throw new Error('Use a disposable PostgreSQL database named *_test');
    }
    process.env.DATABASE_URL = databaseUrl;
    process.env.JWT_SECRET = randomUUID();
    const module = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = module.createNestApplication({ logger: false });
    await (app as ReturnType<typeof module.createNestApplication>).init();
    prisma = app.get(PrismaService);

    const store = await prisma.store.create({
      data: {
        name: 'Lists',
        branches: { create: [{ name: 'Main' }, { name: 'Second' }] },
      },
      include: { branches: { orderBy: { name: 'asc' } } },
    });
    storeId = store.id;
    branchId = store.branches[0].id;
    const add = async (
      name: string,
      quantity: number | null,
      extra: object = {},
    ) => {
      const product = await prisma.product.create({
        data: { name, sku: name, price: 2.5, storeId, ...extra },
      });
      ids[name] = product.id;
      if (quantity !== null) {
        await prisma.inventoryStock.create({
          data: { productId: product.id, branchId, quantity },
        });
      }
    };
    await add('Apple', 50);
    await add('Bread', 10);
    await add('Cake 100%', 4);
    await add('Donut', null);
    await add('Egg', 0, { isActive: false });
    await add('Fig', 0, { archivedAt: new Date(), isActive: false });
    await prisma.inventoryStock.create({
      data: {
        productId: ids.Apple,
        branchId: store.branches[1].id,
        quantity: 20,
      },
    });
    const rule = (name: string, minimum: number, target: number) =>
      prisma.inventoryReorderRule.create({
        data: { productId: ids[name], branchId, minimum, target },
      });
    await rule('Cake 100%', 3, 30);
    await rule('Donut', 5, 25);
  });

  afterAll(async () => {
    await prisma.inventoryStock.deleteMany({
      where: { product: { storeId } },
    });
    await prisma.product.deleteMany({ where: { storeId } });
    await prisma.store.delete({ where: { id: storeId } });
    await app.close();
  });

  const levels = async (query: object) => {
    const page = await app
      .get(InventoryService)
      .findLevels({ storeId, ...query });
    return { ...page, items: page.items.map((row) => row.product) };
  };

  it('finds low products with the rule of their branch, most needed first', async () => {
    // Cake has its own lower minimum. Donut has a rule but was never stocked.
    await expect(levels({ view: 'low' })).resolves.toEqual({
      items: ['Donut', 'Bread'],
      hasMore: false,
    });
    const { items } = await app
      .get(InventoryService)
      .findLevels({ storeId, view: 'low', limit: 1 });
    expect(items).toEqual([
      {
        productId: ids.Donut,
        branchId,
        product: 'Donut',
        sku: 'Donut',
        branch: 'Main',
        price: '2.5',
        quantity: 0,
        minimum: 5,
        target: 25,
        needed: 25,
        isLow: true,
        isActive: true,
        isArchived: false,
      },
    ]);
    await expect(
      levels({ view: 'attention', limit: 3 }),
    ).resolves.toMatchObject({ items: ['Donut', 'Bread', 'Cake 100%'] });
  });

  it('pages through every row once, and searches names literally', async () => {
    const all: string[] = [];
    for (let offset = 0; ; offset += 3) {
      const page = await levels({ limit: 3, offset });
      all.push(...page.items);
      if (!page.hasMore) break;
    }
    expect(all).toEqual([
      'Apple',
      'Apple',
      'Bread',
      'Cake 100%',
      'Donut',
      'Egg',
      'Fig',
    ]);
    await expect(levels({ search: '0%' })).resolves.toMatchObject({
      items: ['Cake 100%'],
    });
    await expect(levels({ search: 'a_p' })).resolves.toMatchObject({
      items: [],
    });
    await expect(
      app.get(InventoryService).summarize({ storeId }),
    ).resolves.toEqual({ value: '210.00', units: 84, lowCount: 2 });
    await expect(
      app.get(InventoryService).summarize({ storeId: randomUUID() }),
    ).resolves.toEqual({ value: '0.00', units: 0, lowCount: 0 });
  });

  it('lists current and archived products apart, with their total stock', async () => {
    const list = async (query: object) =>
      (await app.get(ProductsService).findAll({ storeId, ...query })).map(
        ({ name, stock }) => [name, stock],
      );
    await expect(list({ view: 'archived' })).resolves.toEqual([['Fig', 0]]);
    await expect(list({ view: 'current', limit: 2 })).resolves.toEqual([
      ['Egg', 0],
      ['Donut', 0],
    ]);
    await expect(list({ search: 'apple' })).resolves.toEqual([['Apple', 70]]);
    await prisma.product.update({
      where: { id: ids.Bread },
      data: { parentProductId: ids.Apple },
    });
    await expect(
      list({ usableAs: 'parent', search: 'bread' }),
    ).resolves.toEqual([]);
    await expect(
      list({ usableAs: 'component', search: 'bread' }),
    ).resolves.toEqual([['Bread', 10]]);
  });
});
