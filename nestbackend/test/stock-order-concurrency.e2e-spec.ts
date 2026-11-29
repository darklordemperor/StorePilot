import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { ExpressAdapter } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import * as classTransformer from 'class-transformer';
import * as classValidator from 'class-validator';
import request, { Test as HttpRequest } from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { ApiExceptionFilter } from '../src/common/filters/api-exception.filter';
import { Role, SalesOrderStatus } from '../src/generated/prisma/enums';
import { PrismaService } from '../src/prisma/prisma.service';

const databaseUrl = process.env.STOREPILOT_TEST_DATABASE_URL;
const describeWithDatabase = databaseUrl ? describe : describe.skip;

describeWithDatabase('Stock and sales order concurrency (e2e)', () => {
  let app: INestApplication<App> | undefined;
  let prisma: PrismaService;
  let http: ReturnType<typeof request>;
  let token: string;
  let userId: string | undefined;
  const createdUserIds: string[] = [];
  let storeId: string | undefined;
  let branchId: string;

  beforeAll(async () => {
    if (!databaseUrl || !new URL(databaseUrl).pathname.endsWith('_test')) {
      throw new Error('Use a disposable PostgreSQL database named *_test');
    }
    process.env.DATABASE_URL = databaseUrl;
    process.env.JWT_SECRET = randomUUID();

    const module = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = module.createNestApplication(new ExpressAdapter());
    app.setGlobalPrefix('api');
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        transform: true,
        validatorPackage: classValidator,
        transformerPackage: classTransformer,
      }),
    );
    app.useGlobalFilters(new ApiExceptionFilter());
    await app.init();

    prisma = app.get(PrismaService);
    http = request(app.getHttpServer());
    const owner = await registerAndLogin(Role.OWNER);
    userId = owner.id;
    token = owner.accessToken;

    const store = await prisma.store.create({
      data: { name: 'Concurrency test' },
    });
    storeId = store.id;
    const branch = await prisma.branch.create({
      data: { storeId, name: 'Main' },
    });
    branchId = branch.id;
  });

  afterAll(async () => {
    try {
      if (storeId) {
        await prisma.stockMovement.deleteMany({
          where: { branch: { storeId } },
        });
        await prisma.salesOrder.deleteMany({ where: { storeId } });
        await prisma.inventoryStock.deleteMany({
          where: { branch: { storeId } },
        });
        await prisma.store.delete({ where: { id: storeId } });
      }
      if (createdUserIds.length) {
        await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
      }
    } finally {
      await app?.close();
    }
  });

  async function registerAndLogin(role: Role) {
    const email = `concurrency-${randomUUID()}@example.com`;
    const password = randomUUID();
    await http.post('/api/auth/register').send({ email, password }).expect(201);
    const { id } = await prisma.user.update({
      where: { email },
      data: { role },
    });
    createdUserIds.push(id);
    const login = await http
      .post('/api/auth/login')
      .send({ email, password })
      .expect(201);
    return {
      id,
      accessToken: (login.body as { accessToken: string }).accessToken,
    };
  }

  async function createProduct(quantity?: number) {
    const product = await prisma.product.create({
      data: { storeId: storeId!, sku: randomUUID(), name: 'Coffee', price: 10 },
    });
    if (quantity !== undefined) {
      await prisma.inventoryStock.create({
        data: { productId: product.id, branchId, quantity },
      });
    }
    return product.id;
  }

  async function createDraft(
    items: Array<{ productId: string; quantity: number }>,
  ) {
    const response = await http
      .post('/api/sales-orders')
      .auth(token, { type: 'bearer' })
      .send({
        storeId,
        branchId,
        orderNumber: randomUUID(),
        status: SalesOrderStatus.DRAFT,
        items,
      })
      .expect(201);
    return response.body as { id: string; items: Array<{ id: string }> };
  }

  function changeStatus(
    id: string,
    status: SalesOrderStatus,
    accessToken = token,
  ) {
    return http
      .patch(`/api/sales-orders/${id}`)
      .auth(accessToken, { type: 'bearer' })
      .send({ status });
  }

  async function stockOf(productId: string) {
    return prisma.inventoryStock.findUniqueOrThrow({
      where: { productId_branchId: { productId, branchId } },
    });
  }

  function movementsFor(salesOrderId: string) {
    return prisma.stockMovement.findMany({
      where: { salesOrderId },
      select: { type: true, quantity: true },
    });
  }

  async function waitForBlockedRequests(expected: number) {
    const deadline = Date.now() + 3000;
    do {
      const [result] = await prisma.$queryRaw<Array<{ count: number }>>`
        SELECT count(*)::int FROM pg_stat_activity
        WHERE datname = current_database() AND wait_event_type = 'Lock'
      `;
      if (result.count >= expected) return;
      await delay(20);
    } while (Date.now() < deadline);
    throw new Error(
      `Expected ${expected} requests waiting for PostgreSQL locks`,
    );
  }

  async function overlap(
    first: HttpRequest,
    second: HttpRequest,
    lockItems = false,
  ) {
    // Block writes until both requests are waiting, so this tests a real interleaving.
    const pending: Promise<request.Response>[] = [];
    try {
      await prisma.$transaction(
        async (tx) => {
          await tx.$executeRaw`LOCK TABLE "InventoryStock" IN SHARE MODE`;
          if (lockItems)
            await tx.$executeRaw`LOCK TABLE "SalesOrderItem" IN SHARE MODE`;
          pending.push(Promise.resolve(first));
          await waitForBlockedRequests(1);
          pending.push(Promise.resolve(second));
          await waitForBlockedRequests(2);
        },
        { timeout: 8000 },
      );
    } finally {
      await Promise.allSettled(pending);
    }
    return Promise.all(pending);
  }

  it('deducts and restores stock once when approval and refund are each submitted twice', async () => {
    const productId = await createProduct(20);
    const order = await createDraft([{ productId, quantity: 5 }]);
    const getOrderCount = async () => {
      const result = await prisma.businessStatistic.aggregate({
        _sum: { orderCount: true },
      });
      return result._sum.orderCount ?? 0;
    };
    const initialOrderCount = await getOrderCount();

    const approvals = await overlap(
      changeStatus(order.id, SalesOrderStatus.COMPLETED),
      changeStatus(order.id, SalesOrderStatus.COMPLETED),
    );
    expect(approvals.map(({ status }) => status)).toEqual([200, 200]);
    expect((await stockOf(productId)).quantity).toBe(15);
    expect(await movementsFor(order.id)).toEqual([
      { type: 'SALE', quantity: 5 },
    ]);
    expect(await getOrderCount()).toBe(initialOrderCount + 1);

    const refunds = await overlap(
      changeStatus(order.id, SalesOrderStatus.REFUNDED),
      changeStatus(order.id, SalesOrderStatus.REFUNDED),
    );
    expect(refunds.map(({ status }) => status)).toEqual([200, 200]);
    expect((await stockOf(productId)).quantity).toBe(20);
    expect(await movementsFor(order.id)).toHaveLength(2);
    expect(await movementsFor(order.id)).toContainEqual({
      type: 'RETURN',
      quantity: 5,
    });
    expect(await getOrderCount()).toBe(initialOrderCount);
  });

  it('attributes approval and refund movements to the operator while retaining the order creator', async () => {
    const manager = await registerAndLogin(Role.MANAGER);
    const productId = await createProduct(12);
    const order = await createDraft([{ productId, quantity: 5 }]);

    await changeStatus(
      order.id,
      SalesOrderStatus.COMPLETED,
      manager.accessToken,
    ).expect(200);
    await changeStatus(
      order.id,
      SalesOrderStatus.REFUNDED,
      manager.accessToken,
    ).expect(200);

    const persisted = await prisma.salesOrder.findUniqueOrThrow({
      where: { id: order.id },
      select: {
        userId: true,
        stockMovements: {
          select: { type: true, quantity: true, userId: true },
        },
      },
    });
    expect(persisted.userId).toBe(userId);
    expect(persisted.stockMovements).toHaveLength(2);
    expect(persisted.stockMovements).toEqual(
      expect.arrayContaining([
        { type: 'SALE', quantity: 5, userId: manager.id },
        { type: 'RETURN', quantity: 5, userId: manager.id },
      ]),
    );
    expect((await stockOf(productId)).quantity).toBe(12);
  });

  it('preserves both incoming movements when the stock row does not exist yet', async () => {
    const productId = await createProduct();
    const receive = (quantity: number) =>
      http
        .post('/api/stock-movements')
        .auth(token, { type: 'bearer' })
        .send({ productId, branchId, type: 'IN', quantity });

    const responses = await overlap(receive(4), receive(7));
    expect(responses.map(({ status }) => status)).toEqual([201, 201]);
    expect((await stockOf(productId)).quantity).toBe(11);
    expect(
      await prisma.stockMovement.count({ where: { productId, type: 'IN' } }),
    ).toBe(2);
  });

  it('uses the committed draft item quantity when approval overlaps an edit', async () => {
    const productId = await createProduct(20);
    const order = await createDraft([{ productId, quantity: 2 }]);
    const edit = http
      .patch(`/api/sales-order-items/${order.items[0].id}`)
      .auth(token, { type: 'bearer' })
      .send({ quantity: 5 });

    const responses = await overlap(
      edit,
      changeStatus(order.id, SalesOrderStatus.COMPLETED),
      true,
    );
    expect(responses.map(({ status }) => status)).toEqual([200, 200]);
    expect((await stockOf(productId)).quantity).toBe(15);
    expect(await movementsFor(order.id)).toEqual([
      { type: 'SALE', quantity: 5 },
    ]);
  });

  it('rolls back approval when a later item is out of stock', async () => {
    const [inStock, outOfStock] = [
      await createProduct(),
      await createProduct(),
    ].sort();
    await prisma.inventoryStock.create({
      data: { productId: inStock, branchId, quantity: 8 },
    });
    const order = await createDraft([
      { productId: inStock, quantity: 5 },
      { productId: outOfStock, quantity: 1 },
    ]);

    await changeStatus(order.id, SalesOrderStatus.COMPLETED).expect(400);
    expect((await stockOf(inStock)).quantity).toBe(8);
    expect(await movementsFor(order.id)).toEqual([]);
    const persisted = await prisma.salesOrder.findUniqueOrThrow({
      where: { id: order.id },
    });
    expect(persisted.status).toBe(SalesOrderStatus.DRAFT);
  });

  it('records each direct balance change as an adjustment by the authenticated user', async () => {
    const productId = await createProduct();
    const balance = { productId, branchId, quantity: 8 };
    const created = await http
      .post('/api/inventory-stock')
      .auth(token, { type: 'bearer' })
      .send(balance)
      .expect(201);
    const { id } = created.body as { id: string };
    const endpoint = `/api/inventory-stock/${id}`;

    await http
      .post('/api/inventory-stock')
      .auth(token, { type: 'bearer' })
      .send(balance)
      .expect(409);
    await http
      .patch(endpoint)
      .auth(token, { type: 'bearer' })
      .send({})
      .expect(200);
    const updated = await http
      .patch(endpoint)
      .auth(token, { type: 'bearer' })
      .send({ quantity: 3 })
      .expect(200);
    expect((updated.body as { quantity: number }).quantity).toBe(3);
    await http.delete(endpoint).auth(token, { type: 'bearer' }).expect(200);
    await http.get(endpoint).auth(token, { type: 'bearer' }).expect(404);

    const movements = await prisma.stockMovement.findMany({
      where: { productId, branchId },
      select: { type: true, quantity: true, userId: true },
    });
    expect(movements).toHaveLength(3);
    expect(movements).toEqual(
      expect.arrayContaining(
        [0, 3, 8].map((quantity) => ({
          type: 'ADJUSTMENT',
          quantity,
          userId,
        })),
      ),
    );
  });

  it('preserves archived product and branch history, including later refunds', async () => {
    const productId = await createProduct();
    const anotherProductId = await createProduct();
    const closingBranch = await prisma.branch.create({
      data: { storeId: storeId!, name: 'Closing branch' },
    });
    const balance = { productId, branchId: closingBranch.id, quantity: 8 };
    await http
      .post('/api/inventory-stock')
      .auth(token, { type: 'bearer' })
      .send(balance)
      .expect(201);
    const sale = await http
      .post('/api/sales-orders')
      .auth(token, { type: 'bearer' })
      .send({
        storeId,
        branchId: closingBranch.id,
        orderNumber: randomUUID(),
        items: [{ productId, quantity: 2 }],
      })
      .expect(201);
    const { id: orderId } = sale.body as { id: string };
    const draft = await http
      .post('/api/sales-orders')
      .auth(token, { type: 'bearer' })
      .send({
        storeId,
        branchId: closingBranch.id,
        orderNumber: randomUUID(),
        status: SalesOrderStatus.DRAFT,
        items: [{ productId, quantity: 1 }],
      })
      .expect(201);
    const { id: draftId } = draft.body as { id: string };
    const productUri = `/api/products/${productId}`;
    const branchUri = `/api/branches/${closingBranch.id}`;

    const archivedProduct = await http
      .delete(productUri)
      .auth(token, { type: 'bearer' })
      .expect(200);
    const archive = archivedProduct.body as {
      archivedAt: string;
      isActive: boolean;
    };
    expect(archive.archivedAt).toBeTruthy();
    expect(archive.isActive).toBe(false);
    const duplicate = await http
      .delete(productUri)
      .auth(token, { type: 'bearer' })
      .expect(200);
    expect((duplicate.body as { archivedAt: string }).archivedAt).toBe(
      archive.archivedAt,
    );
    await http
      .post('/api/stock-movements')
      .auth(token, { type: 'bearer' })
      .send({ ...balance, type: 'IN' })
      .expect(400);
    await changeStatus(draftId, SalesOrderStatus.COMPLETED).expect(400);
    expect(await movementsFor(draftId)).toEqual([]);

    const archivedBranch = await http
      .delete(branchUri)
      .auth(token, { type: 'bearer' })
      .expect(200);
    expect(
      (archivedBranch.body as { archivedAt: string }).archivedAt,
    ).toBeTruthy();
    await http
      .post('/api/inventory-stock')
      .auth(token, { type: 'bearer' })
      .send({ ...balance, productId: anotherProductId })
      .expect(400);
    await http.get(productUri).auth(token, { type: 'bearer' }).expect(200);
    await http.get(branchUri).auth(token, { type: 'bearer' }).expect(200);
    await http
      .delete(`/api/stores/${storeId}`)
      .auth(token, { type: 'bearer' })
      .expect(409);
    await changeStatus(orderId, SalesOrderStatus.REFUNDED).expect(200);

    const stock = await prisma.inventoryStock.findUniqueOrThrow({
      where: {
        productId_branchId: {
          productId,
          branchId: closingBranch.id,
        },
      },
    });
    expect(stock.quantity).toBe(8);
    expect(await movementsFor(orderId)).toEqual(
      expect.arrayContaining([
        { type: 'SALE', quantity: 2 },
        { type: 'RETURN', quantity: 2 },
      ]),
    );
  });
});
