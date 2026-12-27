import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import { type INestApplication, ValidationPipe } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import * as classTransformer from 'class-transformer';
import * as classValidator from 'class-validator';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { Role, StockMovementType } from '../src/generated/prisma/enums';
import { PrismaService } from '../src/prisma/prisma.service';

const databaseUrl = process.env.STOREPILOT_TEST_DATABASE_URL;
const describeWithDatabase = databaseUrl ? describe : describe.skip;

describeWithDatabase('Store isolation (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const storeIds: string[] = [];
  const userIds: string[] = [];

  /** One record of every kind in a store of its own. */
  async function createStore(name: string) {
    const store = await prisma.store.create({ data: { name } });
    const storeId = store.id;
    storeIds.push(storeId);
    const [branch, other, category, customer, segment, supplier, product] =
      await Promise.all([
        prisma.branch.create({ data: { storeId, name: 'Main' } }),
        prisma.branch.create({ data: { storeId, name: 'Second' } }),
        prisma.category.create({ data: { storeId, name: 'Drinks' } }),
        prisma.customer.create({ data: { storeId, name: 'Customer' } }),
        prisma.customerSegment.create({ data: { storeId, name: 'Regulars' } }),
        prisma.supplier.create({ data: { storeId, name: 'Supplier' } }),
        prisma.product.create({
          data: { storeId, name: 'Tea', sku: randomUUID(), price: 5 },
        }),
      ]);
    const [branchId, productId] = [branch.id, product.id];
    const order = await prisma.salesOrder.create({
      data: {
        storeId,
        branchId,
        orderNumber: randomUUID(),
        status: 'DRAFT',
        totalAmount: 5,
        items: {
          create: { productId, quantity: 1, unitPrice: 5, lineTotal: 5 },
        },
      },
      include: { items: true },
    });
    const [stock, movement, count, transfer, purchase, heldCart, shift] =
      await Promise.all([
        prisma.inventoryStock.create({ data: { branchId, productId } }),
        prisma.stockMovement.create({
          data: {
            branchId,
            productId,
            quantity: 1,
            type: StockMovementType.ADJUSTMENT,
          },
        }),
        prisma.stockCount.create({ data: { branchId } }),
        prisma.stockTransfer.create({
          data: { sourceBranchId: branchId, destinationBranchId: other.id },
        }),
        prisma.purchaseOrder.create({
          data: {
            branchId,
            supplierId: supplier.id,
            orderNumber: randomUUID(),
          },
        }),
        prisma.heldCart.create({
          data: { storeId, branchId, label: 'Held', form: {} },
        }),
        prisma.cashShift.create({
          data: { branchId, status: 'CLOSED', openingFloat: 0, variance: 5 },
        }),
      ]);
    return {
      id: storeId,
      branch: branchId,
      otherBranch: other.id,
      category: category.id,
      customer: customer.id,
      segment: segment.id,
      supplier: supplier.id,
      product: productId,
      order: order.id,
      item: order.items[0].id,
      stock: stock.id,
      movement: movement.id,
      count: count.id,
      transfer: transfer.id,
      purchase: purchase.id,
      heldCart: heldCart.id,
      shift: shift.id,
    };
  }

  async function createUser(role: Role, storeId: string | null) {
    const user = await prisma.user.create({
      data: {
        email: `${randomUUID()}@storepilot.test`,
        passwordHash: 'unused',
        role,
        storeId,
      },
    });
    userIds.push(user.id);
    const sid = randomUUID();
    await prisma.refreshToken.create({
      data: {
        userId: user.id,
        familyId: sid,
        tokenHash: sid,
        expiresAt: new Date(Date.now() + 3_600_000),
      },
    });
    const token = app
      .get(JwtService, { strict: false })
      .sign({ sub: user.id, email: user.email, role, sid });
    const send = (method: string, path: string, body?: object) => {
      const http = request(app.getHttpServer() as Server);
      const verb = method.toLowerCase() as 'get' | 'post' | 'patch';
      return http[verb](path).auth(token, { type: 'bearer' }).send(body);
    };
    return { id: user.id, send };
  }

  type StoreRecords = Awaited<ReturnType<typeof createStore>>;
  let mine: StoreRecords;
  let theirs: StoreRecords;

  beforeAll(async () => {
    if (!databaseUrl || !new URL(databaseUrl).pathname.endsWith('_test')) {
      throw new Error('Use a disposable PostgreSQL database named *_test');
    }
    process.env.DATABASE_URL = databaseUrl;
    process.env.JWT_SECRET = randomUUID();
    process.env.THROTTLE_DISABLED = 'true';
    const module = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = module.createNestApplication({ logger: false });
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        transform: true,
        validatorPackage: classValidator,
        transformerPackage: classTransformer,
      }),
    );
    await app.init();
    prisma = app.get(PrismaService);
    [mine, theirs] = await Promise.all([
      createStore('Isolation A'),
      createStore('Isolation B'),
    ]);
  });

  afterAll(async () => {
    const inStores = { storeId: { in: storeIds } };
    const branch = inStores;
    await prisma?.user.deleteMany({ where: { id: { in: userIds } } });
    await prisma?.stockMovement.deleteMany({ where: { branch } });
    await prisma?.stockCount.deleteMany({ where: { branch } });
    await prisma?.purchaseOrder.deleteMany({ where: { branch } });
    await prisma?.stockTransfer.deleteMany({
      where: { sourceBranch: inStores },
    });
    await prisma?.salesOrder.deleteMany({ where: inStores });
    await prisma?.cashShift.deleteMany({ where: { branch } });
    await prisma?.inventoryStock.deleteMany({ where: { branch } });
    await prisma?.store.deleteMany({ where: { id: { in: storeIds } } });
    await app?.close();
  });

  const reads = (store: StoreRecords) => [
    `/sales-orders/${store.order}`,
    `/sales-order-items/${store.item}`,
    `/customers/${store.customer}`,
    `/customers/${store.customer}/points`,
    `/customers/${store.customer}/purchases`,
    `/products/${store.product}`,
    `/categories/${store.category}`,
    `/branches/${store.branch}`,
    `/inventory-stock/${store.stock}`,
    `/stock-movements/${store.movement}`,
    `/stock-counts/${store.count}`,
    `/purchase-orders/${store.purchase}`,
  ];

  it('opens records of your own store and refuses those of another', async () => {
    const [manager, newcomer, headOffice] = await Promise.all([
      createUser(Role.MANAGER, mine.id),
      createUser(Role.STAFF, null),
      createUser(Role.OWNER, null),
    ]);
    const statuses = async (user: typeof manager, paths: string[]) =>
      Promise.all(
        paths.map(async (path) => [
          path,
          (await user.send('GET', path)).status,
        ]),
      );
    const all = (paths: string[], status: number) =>
      paths.map((path) => [path, status]);

    expect(await statuses(manager, reads(mine))).toEqual(all(reads(mine), 200));
    expect(await statuses(manager, reads(theirs))).toEqual(
      all(reads(theirs), 403),
    );
    expect(await statuses(newcomer, reads(mine))).toEqual(
      all(reads(mine), 403),
    );
    expect(await statuses(headOffice, reads(theirs))).toEqual(
      all(reads(theirs), 200),
    );
    const missing = await manager.send('GET', `/customers/${randomUUID()}`);
    expect(missing.status).not.toBe(403);
  });

  it('refuses to change, or link to, records of another store', async () => {
    const owner = await createUser(Role.OWNER, mine.id);
    const line = { productId: mine.product, quantity: 1 };
    const requests: Array<[string, string, object?]> = [
      ['PATCH', `/sales-orders/${theirs.order}`, { status: 'CANCELLED' }],
      ['PATCH', `/sales-orders/${theirs.order}/draft-items`, { items: [] }],
      ['POST', `/sales-orders/${theirs.order}/refunds`, {}],
      ['DELETE', `/sales-orders/${theirs.order}`],
      ['PATCH', `/sales-orders/${mine.order}`, { customerId: theirs.customer }],
      [
        'POST',
        '/sales-order-items',
        { ...line, salesOrderId: theirs.order, unitPrice: 1 },
      ],
      ['DELETE', `/sales-order-items/${theirs.item}`],
      ['PATCH', `/customers/${theirs.customer}`, { name: 'Taken' }],
      ['POST', `/customers/${theirs.customer}/points`, { points: 5 }],
      ['DELETE', `/customers/${theirs.customer}`],
      ['PUT', `/customers/segments/${theirs.segment}`, { name: 'Taken' }],
      ['DELETE', `/customers/segments/${theirs.segment}`],
      ['PATCH', `/products/${theirs.product}`, { price: 1 }],
      ['PATCH', `/products/${mine.product}`, { categoryId: theirs.category }],
      [
        'PATCH',
        `/products/${mine.product}`,
        {
          bundleComponents: [
            { componentProductId: theirs.product, quantity: 1 },
          ],
        },
      ],
      ['DELETE', `/products/${theirs.product}`],
      ['PATCH', `/categories/${theirs.category}`, { name: 'Taken' }],
      ['PATCH', `/branches/${theirs.branch}`, { name: 'Taken' }],
      ['PATCH', `/branches/${mine.branch}`, { storeId: theirs.id }],
      ['PATCH', `/inventory-stock/${theirs.stock}`, { quantity: 9 }],
      [
        'POST',
        '/inventory-stock',
        { branchId: theirs.otherBranch, productId: theirs.product },
      ],
      [
        'PUT',
        '/inventory-stock/reorder-rules',
        { branchId: theirs.branch, productId: theirs.product },
      ],
      [
        'POST',
        '/stock-movements',
        { ...line, branchId: theirs.branch, type: 'PURCHASE' },
      ],
      ['POST', '/stock-counts', { branchId: theirs.branch }],
      ['PATCH', `/stock-counts/${theirs.count}/submit`, {}],
      ['PATCH', `/stock-counts/${theirs.count}/review`, {}],
      [
        'POST',
        '/stock-transfers',
        {
          sourceBranchId: theirs.branch,
          destinationBranchId: theirs.otherBranch,
        },
      ],
      ['PATCH', `/stock-transfers/${theirs.transfer}/approve`],
      ['PATCH', `/stock-transfers/${theirs.transfer}/receive`],
      ['PATCH', `/stock-transfers/${theirs.transfer}/cancel`],
      ['PATCH', `/suppliers/${theirs.supplier}`, { name: 'Taken' }],
      ['DELETE', `/suppliers/${theirs.supplier}`],
      ['POST', '/purchase-orders', { branchId: theirs.branch }],
      [
        'POST',
        '/purchase-orders/generate-low-stock',
        { branchId: theirs.branch },
      ],
      ['POST', `/purchase-orders/${theirs.purchase}/receipts`, {}],
      ['PATCH', `/purchase-orders/${theirs.purchase}/cancel`, {}],
      ['PATCH', `/products/${theirs.product}/restore`],
      ['PATCH', `/branches/${theirs.branch}/restore`],
      ['PATCH', `/suppliers/${theirs.supplier}/restore`],
      ['PATCH', `/cash-shifts/${theirs.shift}/review`, {}],
      ['DELETE', `/held-carts/${theirs.heldCart}`],
      ['POST', '/held-carts', { branchId: theirs.branch }],
      [
        'POST',
        '/held-carts',
        { branchId: mine.branch, form: { customerId: theirs.customer } },
      ],
    ];
    const replies: unknown[] = [];
    for (const [method, path, body] of requests) {
      const { status } = await owner.send(method, path, body);
      replies.push([method, path, status]);
    }
    expect(replies).toEqual(
      requests.map(([method, path]) => [method, path, 403]),
    );
  });

  it('adds up only the sales of your own store', async () => {
    const sale = (store: StoreRecords, totalAmount: number) =>
      prisma.salesOrder.create({
        data: {
          storeId: store.id,
          branchId: store.branch,
          orderNumber: randomUUID(),
          status: 'COMPLETED',
          totalAmount,
        },
      });
    await Promise.all([sale(mine, 10), sale(theirs, 1000)]);
    const [manager, headOffice] = await Promise.all([
      createUser(Role.MANAGER, mine.id),
      createUser(Role.OWNER, null),
    ]);

    const summary = await manager.send('GET', '/sales-orders/summary');
    expect(summary.body).toMatchObject({
      completedTotal: '10',
      completedCount: 1,
    });
    const items = await manager.send('GET', '/sales-order-items');
    expect(
      (items.body as Array<{ salesOrderId: string }>).map(
        ({ salesOrderId }) => salesOrderId,
      ),
    ).toEqual([mine.order]);

    // Completing a sale counts for its own store, and for all stores together.
    const today = async (user: typeof manager) => {
      const response = await user.send('GET', '/statistics?period=week');
      const { series } = response.body as {
        series: Array<{ date: string; orderCount: number }>;
      };
      // Days are counted in the time zone of the store.
      const date = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Bangkok',
      }).format();
      return series.find((day) => day.date === date)?.orderCount ?? 0;
    };
    const before = await today(headOffice);
    for (const store of [mine, theirs]) {
      const done = await headOffice.send('POST', '/sales-orders', {
        storeId: store.id,
        branchId: store.branch,
        orderNumber: randomUUID(),
        status: 'DRAFT',
        items: [{ productId: store.product, quantity: 1, unitPrice: 5 }],
      });
      expect(done.status).toBe(201);
      await prisma.inventoryStock.update({
        where: { id: store.stock },
        data: { quantity: 5 },
      });
      const { id } = done.body as { id: string };
      const approved = await headOffice.send('PATCH', `/sales-orders/${id}`, {
        status: 'COMPLETED',
      });
      expect(approved.status).toBe(200);
    }
    expect(await today(manager)).toBe(1);
    expect(await today(headOffice)).toBe(before + 2);
  });

  it("keeps one store's owner away from the users of other stores", async () => {
    const [owner, headOffice, colleague, outsider, newcomer] =
      await Promise.all([
        createUser(Role.OWNER, mine.id),
        createUser(Role.OWNER, null),
        createUser(Role.STAFF, mine.id),
        createUser(Role.STAFF, theirs.id),
        createUser(Role.STAFF, null),
      ]);
    const update = async (id: string, body: object) =>
      (await owner.send('PATCH', `/users/${id}`, body)).status;

    const response = await owner.send('GET', '/users?limit=100');
    const listed = (response.body as Array<{ id: string }>).map(({ id }) => id);
    expect(listed).toEqual(expect.arrayContaining([colleague.id, newcomer.id]));
    expect(listed).not.toContain(outsider.id);
    expect(listed).not.toContain(headOffice.id);

    expect(await update(colleague.id, { name: 'Colleague' })).toBe(200);
    expect(await update(outsider.id, { password: 'taken-over-1' })).toBe(403);
    expect(await update(headOffice.id, { password: 'taken-over-1' })).toBe(403);
    expect(await update(colleague.id, { storeId: theirs.id })).toBe(403);
    expect(await update(newcomer.id, { storeId: mine.id })).toBe(200);

    // Neither route may make an owner of every store.
    expect(await update(owner.id, { storeId: null })).toBe(200);
    const created = await owner.send('POST', '/users', {
      email: `${randomUUID()}@storepilot.test`,
      password: 'password-1',
      role: Role.OWNER,
    });
    const { id } = created.body as { id: string };
    userIds.push(id);
    const owners = await prisma.user.findMany({
      where: { id: { in: [owner.id, id] } },
      select: { storeId: true },
    });
    expect(owners).toEqual([{ storeId: mine.id }, { storeId: mine.id }]);
  });
});
