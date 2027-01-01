import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { ExpressAdapter } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import * as classTransformer from 'class-transformer';
import * as classValidator from 'class-validator';
import request, { Test as HttpRequest } from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { ApiErrorLog } from '../src/common/filters/api-error-log';
import { ApiExceptionFilter } from '../src/common/filters/api-exception.filter';
import type { ActivityEvent } from '../src/generated/prisma/client';
import {
  ActivityAction,
  Role,
  SalesOrderStatus,
} from '../src/generated/prisma/enums';
import { PrismaService } from '../src/prisma/prisma.service';

const databaseUrl = process.env.STOREPILOT_TEST_DATABASE_URL;
const describeWithDatabase = databaseUrl ? describe : describe.skip;

jest.setTimeout(30_000);

describeWithDatabase('Stock and sales order concurrency (e2e)', () => {
  let app: INestApplication<App> | undefined;
  let prisma: PrismaService;
  let http: ReturnType<typeof request>;
  let token: string;
  let userId: string | undefined;
  const createdUserIds: string[] = [];
  let storeId: string | undefined;
  let branchId: string;
  let logDirectory: string | undefined;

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
    logDirectory = await mkdtemp(join(tmpdir(), 'storepilot-api-e2e-'));
    app.useGlobalFilters(
      new ApiExceptionFilter(
        new ApiErrorLog(join(logDirectory, 'errors.jsonl')),
      ),
    );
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
      if (storeId || createdUserIds.length) {
        await prisma.activityEvent.deleteMany({
          where: {
            OR: [
              ...(storeId ? [{ storeId }] : []),
              { actorId: { in: createdUserIds } },
            ],
          },
        });
      }
      if (storeId) {
        await prisma.stockMovement.deleteMany({
          where: { branch: { storeId } },
        });
        await prisma.salesRefund.deleteMany({ where: { branch: { storeId } } });
        await prisma.stockCount.deleteMany({ where: { branch: { storeId } } });
        await prisma.stockTransfer.deleteMany({
          where: { sourceBranch: { storeId } },
        });
        await prisma.purchaseOrder.deleteMany({
          where: { branch: { storeId } },
        });
        await prisma.salesOrder.deleteMany({ where: { storeId } });
        await prisma.cashShift.deleteMany({
          where: { branch: { storeId } },
        });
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
      if (logDirectory) {
        await rm(logDirectory, { recursive: true, force: true });
      }
    }
  });

  async function registerAndLogin(role: Role, assignedStoreId = storeId) {
    const email = `concurrency-${randomUUID()}@example.com`;
    const password = randomUUID();
    await http.post('/api/auth/register').send({ email, password }).expect(201);
    const { id } = await prisma.user.update({
      where: { email },
      data: {
        role,
        ...(role !== Role.OWNER && assignedStoreId
          ? { storeId: assignedStoreId }
          : {}),
      },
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
    return response.body as {
      id: string;
      updatedAt: string;
      items: Array<{ id: string }>;
    };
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

  function saveDraftItems(
    id: string,
    updatedAt: string,
    items: Array<{ id?: string; productId: string; quantity: number }>,
    accessToken = token,
  ) {
    return http
      .patch(`/api/sales-orders/${id}/draft-items`)
      .auth(accessToken, { type: 'bearer' })
      .send({ updatedAt, items });
  }

  it('records committed business activity with actors and exposes filtered history only to owners', async () => {
    const manager = await registerAndLogin(Role.MANAGER);
    const staff = await registerAndLogin(Role.STAFF);
    const actorName = `Audit Manager ${randomUUID().slice(0, 8)}`;
    await prisma.user.update({
      where: { id: manager.id },
      data: { name: actorName },
    });
    const productId = await createProduct(10);
    const destination = await prisma.branch.create({
      data: { storeId: storeId!, name: 'Audit destination' },
    });
    const asOwner = { type: 'bearer' } as const;
    const getActivity = (query: Record<string, string | number> = {}) =>
      http.get('/api/activity').auth(token, asOwner).query(query);
    const parsed = (body: unknown) =>
      body as { events: ActivityEvent[]; hasMore: boolean };

    await http.get('/api/activity').expect(401);
    for (const user of [manager, staff]) {
      await http
        .get('/api/activity')
        .auth(user.accessToken, asOwner)
        .expect(403);
    }
    await getActivity({ category: 'other' }).expect(400);
    await getActivity({
      startDate: '2026-07-02',
      endDate: '2026-07-01',
    }).expect(400);
    await getActivity({ startDate: '2026-02-30' }).expect(400);

    const orderNumber = `AUDIT_%${randomUUID().slice(0, 8)}`;
    const created = await http
      .post('/api/sales-orders')
      .auth(staff.accessToken, asOwner)
      .send({
        storeId,
        branchId,
        orderNumber,
        status: 'DRAFT',
        items: [{ productId, quantity: 2 }],
      })
      .expect(201);
    const sale = created.body as {
      id: string;
      updatedAt: string;
      items: Array<{ id: string }>;
    };
    await saveDraftItems(
      sale.id,
      sale.updatedAt,
      [{ id: sale.items[0].id, productId, quantity: 3 }],
      manager.accessToken,
    ).expect(200);
    await changeStatus(
      sale.id,
      SalesOrderStatus.COMPLETED,
      manager.accessToken,
    ).expect(200);
    await changeStatus(
      sale.id,
      SalesOrderStatus.COMPLETED,
      manager.accessToken,
    ).expect(200);
    const refundId = randomUUID();
    for (let attempt = 0; attempt < 2; attempt++) {
      await http
        .post(`/api/sales-orders/${sale.id}/refunds`)
        .auth(manager.accessToken, asOwner)
        .send({
          refundId,
          items: [{ salesOrderItemId: sale.items[0].id, quantity: 1 }],
        })
        .expect(201);
    }
    await changeStatus(
      sale.id,
      SalesOrderStatus.CANCELLED,
      manager.accessToken,
    ).expect(200);
    await http
      .delete(`/api/sales-orders/${sale.id}`)
      .auth(token, asOwner)
      .expect(200);

    const transferRoute = '/api/stock-transfers';
    const transferInput = {
      sourceBranchId: branchId,
      destinationBranchId: destination.id,
      items: [{ productId, quantity: 1 }],
    };
    const requested = await http
      .post(transferRoute)
      .auth(staff.accessToken, asOwner)
      .send(transferInput)
      .expect(201);
    const transferId = (requested.body as { id: string }).id;
    await http
      .patch(`${transferRoute}/${transferId}/receive`)
      .auth(staff.accessToken, asOwner)
      .expect(409);
    await http
      .patch(`${transferRoute}/${transferId}/approve`)
      .auth(manager.accessToken, asOwner)
      .expect(200);
    for (let attempt = 0; attempt < 2; attempt++) {
      await http
        .patch(`${transferRoute}/${transferId}/receive`)
        .auth(staff.accessToken, asOwner)
        .expect(200);
    }
    const second = await http
      .post(transferRoute)
      .auth(staff.accessToken, asOwner)
      .send(transferInput)
      .expect(201);
    const secondId = (second.body as { id: string }).id;
    await http
      .patch(`${transferRoute}/${secondId}/cancel`)
      .auth(manager.accessToken, asOwner)
      .expect(200);

    const reason = `Corrected physical count ${randomUUID()}`;
    const adjustment = await http
      .post('/api/stock-movements')
      .auth(manager.accessToken, asOwner)
      .send({
        branchId: destination.id,
        productId,
        type: 'ADJUSTMENT',
        quantity: 0,
        note: reason,
      })
      .expect(201);
    const movementId = (adjustment.body as { id: string }).id;
    for (let attempt = 0; attempt < 2; attempt++) {
      await http
        .patch(`/api/users/${staff.id}`)
        .auth(token, asOwner)
        .send({ role: 'MANAGER', name: 'Audit promoted staff' })
        .expect(200);
    }

    const exactOrder = await getActivity({
      search: orderNumber.toLowerCase(),
    }).expect(200);
    const events = parsed(exactOrder.body).events;
    expect(events).toHaveLength(6);
    const byAction = new Map(events.map((event) => [event.action, event]));
    expect(byAction.get(ActivityAction.SALE_CREATED)).toMatchObject({
      actorId: staff.id,
      subjectId: sale.id,
    });
    expect(byAction.get(ActivityAction.SALE_EDITED)).toMatchObject({
      actorName,
      actorId: manager.id,
    });
    expect(byAction.get(ActivityAction.SALE_COMPLETED)).toMatchObject({
      actorId: manager.id,
    });
    expect(byAction.get(ActivityAction.SALE_CANCELLED)).toMatchObject({
      actorId: manager.id,
    });
    expect(byAction.get(ActivityAction.SALE_DELETED)).toMatchObject({
      actorId: userId,
    });
    expect(byAction.get(ActivityAction.REFUND_ISSUED)).toMatchObject({
      actorName,
      subjectId: refundId,
      amount: '10',
    });
    expect(
      events.every(
        ({ id, createdAt }) =>
          id.length === 36 && Number.isFinite(Date.parse(String(createdAt))),
      ),
    ).toBe(true);
    expect(new Set(events.map(({ id }) => id)).size).toBe(events.length);
    expect(exactOrder.text).not.toContain('passwordHash');

    const wildcard = await getActivity({ search: '%_' }).expect(200);
    expect(parsed(wildcard.body).events).toEqual([]);
    const paged = await getActivity({
      search: orderNumber,
      category: 'SALES',
      limit: 2,
      page: 1,
    }).expect(200);
    expect(parsed(paged.body).hasMore).toBe(true);
    const next = await getActivity({
      search: orderNumber,
      category: 'SALES',
      limit: 2,
      page: 2,
    }).expect(200);
    expect(parsed(next.body).events.map(({ id }) => id)).not.toContain(
      parsed(paged.body).events[0].id,
    );

    const transferEvents = parsed(
      (
        await getActivity({
          category: 'TRANSFERS',
          search: transferId,
          branchId: destination.id,
        }).expect(200)
      ).body,
    ).events;
    expect(transferEvents.map(({ action }) => action)).toEqual([
      'TRANSFER_RECEIVED',
      'TRANSFER_APPROVED',
      'TRANSFER_REQUESTED',
    ]);
    expect(transferEvents[0]).toMatchObject({
      actorId: staff.id,
      destinationName: destination.name,
    });
    const cancelled = parsed(
      (
        await getActivity({ category: 'TRANSFERS', search: secondId }).expect(
          200,
        )
      ).body,
    ).events;
    expect(cancelled).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          action: 'TRANSFER_CANCELLED',
          actorId: manager.id,
        }),
      ]),
    );
    const adjustmentEvents = parsed(
      (
        await getActivity({ category: 'ADJUSTMENTS', search: reason }).expect(
          200,
        )
      ).body,
    ).events;
    expect(adjustmentEvents).toMatchObject([
      { actorId: manager.id, quantity: 0, note: reason, subjectId: movementId },
    ]);
    const roleEvents = parsed(
      (await getActivity({ category: 'ROLES', search: staff.id }).expect(200))
        .body,
    ).events;
    expect(roleEvents).toMatchObject([
      { actorId: userId, previousRole: 'STAFF', newRole: 'MANAGER' },
    ]);

    await http
      .delete(`/api/users/${manager.id}`)
      .auth(token, asOwner)
      .expect(200);
    const retained = parsed(
      (
        await getActivity({ search: actorName, category: 'REFUNDS' }).expect(
          200,
        )
      ).body,
    ).events;
    expect(retained).toMatchObject([
      { actorId: manager.id, actorName, subjectId: refundId },
    ]);
    for (const [createdAt, subjectLabel] of [
      ['2026-06-30T16:59:59.999Z', 'outside-before'],
      ['2026-06-30T17:00:00.000Z', 'included-first'],
      ['2026-07-01T16:59:59.999Z', 'included-last'],
      ['2026-07-01T17:00:00.000Z', 'outside-after'],
    ]) {
      await prisma.activityEvent.create({
        data: {
          action: 'SALE_CREATED',
          subjectId: sale.id,
          subjectLabel,
          branchId,
          createdAt,
        },
      });
    }
    const dateFiltered = parsed(
      (
        await getActivity({
          search: sale.id,
          category: 'SALES',
          startDate: '2026-07-01',
          endDate: '2026-07-01',
        }).expect(200)
      ).body,
    ).events;
    expect(dateFiltered.map(({ subjectLabel }) => subjectLabel)).toEqual([
      'included-last',
      'included-first',
    ]);
  });

  it('compares Bangkok-day sales and refunds with end-of-period stock and flags gaps in stock history', async () => {
    const reportBranch = await prisma.branch.create({
      data: { storeId: storeId!, name: 'Performance Main' },
    });
    const otherBranch = await prisma.branch.create({
      data: {
        storeId: storeId!,
        name: 'Performance Returns',
        archivedAt: new Date('2026-07-03T18:00:00Z'),
      },
    });
    const zeroBranch = await prisma.branch.create({
      data: { storeId: storeId!, name: 'Performance No Activity' },
    });
    const productId = await createProduct();
    const anchored = await createProduct();
    const reversed = await createProduct();
    const unknown = await createProduct();
    const before = new Date('2026-06-30T16:59:59.999Z');
    const start = new Date('2026-06-30T17:00:00.000Z');
    const during = new Date('2026-07-01T11:00:00.000Z');
    const last = new Date('2026-07-01T16:59:59.999Z');
    const end = new Date('2026-07-01T17:00:00.000Z');
    const sale = await prisma.salesOrder.create({
      data: {
        storeId: storeId!,
        branchId: reportBranch.id,
        status: 'COMPLETED',
        orderNumber: randomUUID(),
        totalAmount: '100.10',
        refundedAmount: '35.05',
        createdAt: before,
      },
    });
    const cancelled = await prisma.salesOrder.create({
      data: {
        storeId: storeId!,
        branchId: reportBranch.id,
        status: 'CANCELLED',
        orderNumber: randomUUID(),
        totalAmount: '20.00',
        createdAt: before,
      },
    });
    const legacy = await prisma.salesOrder.create({
      data: {
        storeId: storeId!,
        branchId: otherBranch.id,
        status: 'REFUNDED',
        orderNumber: randomUUID(),
        totalAmount: '30.00',
        refundedAmount: '30.00',
        createdAt: before,
      },
    });
    const nextDay = await prisma.salesOrder.create({
      data: {
        storeId: storeId!,
        branchId: otherBranch.id,
        status: 'COMPLETED',
        orderNumber: randomUUID(),
        totalAmount: '19.00',
        createdAt: during,
      },
    });
    await prisma.salesOrder.create({
      data: {
        storeId: storeId!,
        branchId: reportBranch.id,
        status: 'DRAFT',
        orderNumber: randomUUID(),
        totalAmount: '500.00',
        createdAt: during,
      },
    });
    const refund = await prisma.salesRefund.create({
      data: {
        branchId: reportBranch.id,
        salesOrderId: sale.id,
        orderNumber: sale.orderNumber,
        amount: '25.05',
        createdAt: last,
      },
    });
    await prisma.salesRefund.create({
      data: {
        branchId: reportBranch.id,
        salesOrderId: sale.id,
        orderNumber: sale.orderNumber,
        amount: '10.00',
        createdAt: end,
      },
    });

    await prisma.inventoryStock.createMany({
      data: [
        {
          branchId: reportBranch.id,
          productId,
          quantity: 8,
          createdAt: before,
        },
        {
          branchId: reportBranch.id,
          productId: anchored,
          quantity: 5,
          createdAt: before,
        },
        {
          branchId: reportBranch.id,
          productId: reversed,
          quantity: 20,
          createdAt: before,
        },
        {
          branchId: reportBranch.id,
          productId: unknown,
          quantity: 5,
          createdAt: before,
        },
        { branchId: otherBranch.id, productId, quantity: 5, createdAt: before },
      ],
    });
    await prisma.stockMovement.createMany({
      data: [
        {
          branchId: reportBranch.id,
          productId,
          salesOrderId: sale.id,
          type: 'SALE',
          quantity: 2,
          createdAt: start,
        },
        {
          branchId: reportBranch.id,
          productId,
          salesOrderId: sale.id,
          salesRefundId: refund.id,
          type: 'RETURN',
          quantity: 1,
          createdAt: last,
        },
        {
          branchId: reportBranch.id,
          productId,
          salesOrderId: cancelled.id,
          type: 'SALE',
          quantity: 1,
          createdAt: during,
        },
        {
          branchId: reportBranch.id,
          productId,
          salesOrderId: cancelled.id,
          type: 'RETURN',
          quantity: 1,
          createdAt: last,
        },
        {
          branchId: otherBranch.id,
          productId,
          salesOrderId: legacy.id,
          type: 'SALE',
          quantity: 1,
          createdAt: before,
        },
        {
          branchId: otherBranch.id,
          productId,
          salesOrderId: legacy.id,
          type: 'RETURN',
          quantity: 1,
          createdAt: during,
        },
        {
          branchId: otherBranch.id,
          productId,
          salesOrderId: nextDay.id,
          type: 'SALE',
          quantity: 2,
          createdAt: end,
        },
        {
          branchId: reportBranch.id,
          productId: anchored,
          type: 'ADJUSTMENT',
          quantity: 12,
          createdAt: before,
        },
        {
          branchId: reportBranch.id,
          productId: anchored,
          type: 'OUT',
          quantity: 3,
          createdAt: last,
        },
        {
          branchId: reportBranch.id,
          productId: anchored,
          type: 'ADJUSTMENT',
          quantity: 5,
          createdAt: end,
        },
        {
          branchId: reportBranch.id,
          productId: reversed,
          type: 'IN',
          quantity: 4,
          createdAt: end,
        },
        {
          branchId: reportBranch.id,
          productId: unknown,
          type: 'ADJUSTMENT',
          quantity: 5,
          createdAt: end,
        },
      ],
    });

    const scope = await prisma.store.create({
      data: { name: 'Other performance store' },
    });
    try {
      const excluded = await prisma.branch.create({
        data: { storeId: scope.id, name: 'Excluded performance branch' },
      });
      const params = {
        startDate: '2026-07-01',
        endDate: '2026-07-01',
        storeId,
      };
      const endpoint = '/api/statistics/branch-performance';
      await http.get(endpoint).query(params).expect(401);
      const requestReport = (query: typeof params) =>
        http.get(endpoint).auth(token, { type: 'bearer' }).query(query);
      await requestReport({ ...params, startDate: '2026-02-30' }).expect(400);
      await requestReport({ ...params, startDate: '2026-07-02' }).expect(400);
      await requestReport(params)
        .expect(200)
        .expect(({ body }) => {
          const report = body as {
            startDate: string;
            endDate: string;
            branches: {
              id: string;
              grossSales: string;
              refunds: string;
              cancellations: string;
              netSales: string;
            }[];
          };
          expect(report.startDate).toBe('2026-07-01');
          expect(report.endDate).toBe('2026-07-01');
          expect(report.branches.map((branch) => branch.id)).not.toContain(
            excluded.id,
          );
          const main = report.branches.find(
            (branch) => branch.id === reportBranch.id,
          )!;
          expect(main).toMatchObject({
            completedOrders: 2,
            knownStockUnits: 33,
            unknownStockProducts: 1,
          });
          expect(
            [
              main.grossSales,
              main.refunds,
              main.cancellations,
              main.netSales,
            ].map(Number),
          ).toEqual([120.1, 25.05, 20, 75.05]);
          const returns = report.branches.find(
            (branch) => branch.id === otherBranch.id,
          )!;
          expect(returns).toMatchObject({
            completedOrders: 0,
            knownStockUnits: 7,
            unknownStockProducts: 0,
          });
          expect(Number(returns.refunds)).toBe(30);
          expect(Number(returns.netSales)).toBe(-30);
          expect(
            report.branches.find((branch) => branch.id === zeroBranch.id),
          ).toMatchObject({
            completedOrders: 0,
            knownStockUnits: 0,
            unknownStockProducts: 0,
          });
        });
    } finally {
      await prisma.store.delete({ where: { id: scope.id } });
    }
  });

  it('filters customers with live, store-scoped segment rules and shows paginated net purchase history', async () => {
    const manager = await registerAndLogin(Role.MANAGER);
    const staff = await registerAndLogin(Role.STAFF);
    const productId = await createProduct(10);
    const customer = await prisma.customer.create({
      data: { name: 'Literal %_ Rewards', storeId: storeId! },
    });
    const other = await prisma.customer.create({
      data: { name: 'Literal QA prospect', storeId: storeId! },
    });
    const fixture = { storeId: storeId!, branchId, customerId: customer.id };
    await prisma.salesOrder.createMany({
      data: [
        {
          ...fixture,
          orderNumber: randomUUID(),
          status: 'COMPLETED',
          totalAmount: '40.00',
          createdAt: new Date('2025-01-04T09:00:00Z'),
        },
        {
          ...fixture,
          orderNumber: randomUUID(),
          status: 'REFUNDED',
          totalAmount: '60.00',
          refundedAmount: '60.00',
          createdAt: new Date('2025-01-03T09:00:00Z'),
        },
        {
          ...fixture,
          orderNumber: randomUUID(),
          status: 'DRAFT',
          totalAmount: '120.00',
          createdAt: new Date('2025-01-02T09:00:00Z'),
        },
        {
          ...fixture,
          orderNumber: randomUUID(),
          status: 'CANCELLED',
          totalAmount: '120.00',
          createdAt: new Date('2025-01-01T09:00:00Z'),
        },
      ],
    });
    const createSegment = (accessToken: string) =>
      http
        .post('/api/customers/segments')
        .auth(accessToken, { type: 'bearer' })
        .send({
          storeId,
          name: 'Repeat buyers',
          minimumPurchases: 2,
          minimumNetSpend: 50,
        });
    await createSegment(staff.accessToken).expect(403);
    const segment = (await createSegment(manager.accessToken).expect(201))
      .body as { id: string };
    await createSegment(manager.accessToken).expect(409);
    await http
      .get('/api/customers/segments')
      .query({ storeId })
      .auth(staff.accessToken, { type: 'bearer' })
      .expect(200)
      .expect(({ body }) => {
        expect(body).toEqual([
          expect.objectContaining({ id: segment.id, name: 'Repeat buyers' }),
        ]);
      });
    const segmentQuery = () =>
      http
        .get('/api/customers/directory')
        .query({ segmentId: segment.id })
        .auth(staff.accessToken, { type: 'bearer' });
    await segmentQuery()
      .expect(200)
      .expect(({ body }) => {
        expect(body).toEqual({
          items: [],
          total: 0,
          purchases: 0,
          topCustomer: null,
        });
      });
    await http
      .get('/api/customers/directory')
      .query({ segmentId: segment.id, storeId: randomUUID() })
      .auth(staff.accessToken, { type: 'bearer' })
      .expect(403);
    await http
      .get('/api/customers/directory')
      .query({ segmentId: segment.id, storeId: randomUUID() })
      .auth(token, { type: 'bearer' })
      .expect(400);
    await http
      .get('/api/customers/directory')
      .query({ storeId, search: '%_' })
      .auth(staff.accessToken, { type: 'bearer' })
      .expect(200)
      .expect(({ body }) => {
        expect(body).toMatchObject({
          total: 1,
          items: [expect.objectContaining({ id: customer.id })],
        });
      });
    await http
      .get('/api/customers/directory')
      .query({ storeId, search: 'literal', limit: 1, offset: 5 })
      .auth(staff.accessToken, { type: 'bearer' })
      .expect(200)
      .expect(({ body }) => {
        expect(body).toMatchObject({ total: 2, items: [] });
      });

    const placed = (
      await http
        .post('/api/sales-orders')
        .auth(manager.accessToken, { type: 'bearer' })
        .send({
          ...fixture,
          orderNumber: randomUUID(),
          items: [{ productId, quantity: 2, unitPrice: 8 }],
        })
        .expect(201)
    ).body as { id: string; items: { id: string }[] };
    await segmentQuery()
      .expect(200)
      .expect(({ body }) => {
        const directory = body as {
          total: number;
          items: { id: string; netSpend: string; purchases: number }[];
        };
        expect(directory.total).toBe(1);
        expect(directory.items).toEqual([
          expect.objectContaining({ id: customer.id, purchases: 2 }),
        ]);
        expect(Number(directory.items[0].netSpend)).toBe(56);
      });
    const history = (offset = 0, limit = 20) =>
      http
        .get(`/api/customers/${customer.id}/purchases`)
        .query({ limit, offset })
        .auth(staff.accessToken, { type: 'bearer' });
    await history(0, 1)
      .expect(200)
      .expect(({ body }) => {
        expect(body).toMatchObject({
          total: 3,
          purchases: 2,
          netSpend: '56.00',
          items: [
            {
              id: placed.id,
              items: [
                {
                  quantity: 2,
                  refundedQuantity: 0,
                  product: { name: 'Coffee' },
                },
              ],
            },
          ],
        });
      });
    await history(2, 1)
      .expect(200)
      .expect(({ body }) => {
        expect(body).toMatchObject({
          total: 3,
          items: [{ status: 'REFUNDED', refundedAmount: '60.00' }],
        });
      });
    await http
      .get(`/api/customers/${other.id}/purchases`)
      .auth(staff.accessToken, { type: 'bearer' })
      .expect(200)
      .expect(({ body }) => {
        expect(body).toMatchObject({
          total: 0,
          purchases: 0,
          netSpend: '0.00',
          items: [],
        });
      });

    await http
      .post(`/api/sales-orders/${placed.id}/refunds`)
      .auth(manager.accessToken, { type: 'bearer' })
      .send({
        refundId: randomUUID(),
        items: [{ salesOrderItemId: placed.items[0].id, quantity: 1 }],
      })
      .expect(201);
    await history()
      .expect(200)
      .expect(({ body }) => {
        expect(body).toMatchObject({
          purchases: 2,
          netSpend: '48.00',
        });
        expect((body as { items: unknown[] }).items).toContainEqual(
          expect.objectContaining({ id: placed.id, refundedAmount: '8.00' }),
        );
      });
    await segmentQuery()
      .expect(200)
      .expect(({ body }) => {
        expect(body).toMatchObject({ total: 0, items: [] });
      });

    const segmentPath = `/api/customers/segments/${segment.id}`;
    const change = {
      name: 'Repeat buyers after returns',
      minimumPurchases: 2,
      minimumNetSpend: 48,
    };
    await http
      .put(segmentPath)
      .auth(staff.accessToken, { type: 'bearer' })
      .send(change)
      .expect(403);
    await http
      .put(segmentPath)
      .auth(manager.accessToken, { type: 'bearer' })
      .send(change)
      .expect(200);
    await segmentQuery()
      .expect(200)
      .expect(({ body }) => {
        expect(body).toMatchObject({ total: 1, items: [{ id: customer.id }] });
      });
    await http
      .delete(segmentPath)
      .auth(staff.accessToken, { type: 'bearer' })
      .expect(403);
    await http
      .delete(segmentPath)
      .auth(manager.accessToken, { type: 'bearer' })
      .expect(200);
    await segmentQuery().expect(404);
  });

  it('records an item refund exactly once, exports it, and refunds only the remaining units through the full action', async () => {
    const manager = await registerAndLogin(Role.MANAGER);
    const staff = await registerAndLogin(Role.STAFF);
    const firstProduct = await createProduct(8);
    const secondProduct = await createProduct(6);
    const orderNumber = `PARTIAL-${randomUUID()}`;
    const orderInput = {
      branchId,
      storeId,
      orderNumber,
      items: [
        { productId: firstProduct, quantity: 3, unitPrice: 3.3333 },
        { productId: secondProduct, quantity: 1, unitPrice: 5 },
      ],
    };
    await http
      .post('/api/sales-orders')
      .auth(manager.accessToken, { type: 'bearer' })
      .send({ ...orderInput, status: 'REFUNDED' })
      .expect(400);
    const sale = (
      await http
        .post('/api/sales-orders')
        .auth(manager.accessToken, { type: 'bearer' })
        .send(orderInput)
        .expect(201)
    ).body as {
      id: string;
      createdAt: string;
      items: { id: string; productId: string }[];
    };
    const line = sale.items.find((item) => item.productId === firstProduct)!;
    const items = [{ salesOrderItemId: line.id, quantity: 1 }];
    const refundId = randomUUID();
    const newRefund = (
      reference: string,
      quantities = items,
      accessToken = manager.accessToken,
    ) =>
      http
        .post(`/api/sales-orders/${sale.id}/refunds`)
        .auth(accessToken, { type: 'bearer' })
        .send({ refundId: reference, items: quantities });
    await newRefund(refundId, items, staff.accessToken).expect(403);
    await newRefund(refundId, [items[0], items[0]]).expect(400);
    await newRefund(refundId, [{ ...items[0], quantity: 0 }]).expect(400);
    await Promise.all([
      newRefund(refundId).expect(201),
      newRefund(refundId.toUpperCase()).expect(201),
    ]);
    await newRefund(refundId, [{ ...items[0], quantity: 2 }]).expect(409);
    await newRefund(randomUUID(), [{ ...items[0], quantity: 3 }])
      .expect(400)
      .expect(({ body }) => {
        expect(body).toMatchObject({ code: 'REFUND_QUANTITY_UNAVAILABLE' });
      });
    await newRefund(randomUUID(), [
      items[0],
      { salesOrderItemId: randomUUID(), quantity: 1 },
    ]).expect(400);
    expect((await stockOf(firstProduct)).quantity).toBe(6);
    expect((await stockOf(secondProduct)).quantity).toBe(5);

    const date = new Date(Date.parse(sale.createdAt) + 7 * 3_600_000)
      .toISOString()
      .slice(0, 10);
    const report = () =>
      http
        .get('/api/sales-orders/report')
        .auth(manager.accessToken, { type: 'bearer' })
        .query({ startDate: date, endDate: date, search: orderNumber });
    await report()
      .expect(200)
      .expect(({ body }) => {
        expect(body).toEqual([
          expect.objectContaining({
            status: 'COMPLETED',
            totalAmount: '15.00',
            refundAmount: '3.33',
          }),
        ]);
      });
    const detail = () =>
      http
        .get(`/api/sales-orders/${sale.id}`)
        .auth(staff.accessToken, { type: 'bearer' });
    await detail()
      .expect(200)
      .expect(({ body }) => {
        expect(body).toMatchObject({
          status: 'COMPLETED',
          refundedAmount: '3.33',
          refunds: [{ id: refundId, amount: '3.33', user: { id: manager.id } }],
        });
        const order = body as { items: object[]; refunds: { user: object }[] };
        expect(order.items).toContainEqual(
          expect.objectContaining({ id: line.id, refundedQuantity: 1 }),
        );
        expect(order.refunds[0].user).not.toHaveProperty('passwordHash');
      });
    const firstEntry = await prisma.stockMovement.findMany({
      where: { salesRefundId: refundId },
    });
    expect(firstEntry).toEqual([
      expect.objectContaining({
        type: 'RETURN',
        quantity: 1,
        productId: firstProduct,
        userId: manager.id,
        branchId,
      }),
    ]);

    await changeStatus(
      sale.id,
      SalesOrderStatus.REFUNDED,
      manager.accessToken,
    ).expect(200);
    await newRefund(refundId).expect(201);
    await newRefund(randomUUID()).expect(409);
    await detail()
      .expect(200)
      .expect(({ body }) => {
        expect(body).toMatchObject({
          status: 'REFUNDED',
          refundedAmount: '15',
        });
        expect(
          (body as { refunds: { amount: string }[] }).refunds
            .map((refund) => refund.amount)
            .sort((a, b) => a.localeCompare(b)),
        ).toEqual(['11.67', '3.33']);
      });
    await report()
      .expect(200)
      .expect(({ body }) => {
        expect(body).toEqual([
          expect.objectContaining({
            status: 'REFUNDED',
            totalAmount: '15.00',
            refundAmount: '15.00',
          }),
        ]);
      });
    expect((await stockOf(firstProduct)).quantity).toBe(8);
    expect((await stockOf(secondProduct)).quantity).toBe(6);
  });

  it('serializes different refund references competing for one remaining unit and preserves refund records after order deletion', async () => {
    const productId = await createProduct(2);
    const payload = {
      storeId,
      branchId,
      orderNumber: `RACE-${randomUUID()}`,
      items: [{ productId, quantity: 2 }],
    };
    const order = (
      await http
        .post('/api/sales-orders')
        .auth(token, { type: 'bearer' })
        .send(payload)
        .expect(201)
    ).body as { id: string; items: { id: string }[] };
    const refund = (refundId: string) =>
      http
        .post(`/api/sales-orders/${order.id}/refunds`)
        .auth(token, { type: 'bearer' })
        .send({
          refundId,
          items: [{ salesOrderItemId: order.items[0].id, quantity: 1 }],
        });
    const first = randomUUID();
    await refund(first).expect(201);
    const final = await Promise.all([
      refund(randomUUID()),
      refund(randomUUID()),
    ]);
    expect(final.map((result) => result.status).sort()).toEqual([201, 409]);
    expect((await stockOf(productId)).quantity).toBe(2);
    await http
      .delete(`/api/sales-orders/${order.id}`)
      .auth(token, { type: 'bearer' })
      .expect(200);
    expect((await stockOf(productId)).quantity).toBe(2);
    expect(
      await prisma.salesRefund.findUnique({
        where: { id: first },
        include: { items: true, stockMovements: true },
      }),
    ).toMatchObject({
      salesOrderId: null,
      orderNumber: payload.orderNumber,
      items: [{ salesOrderItemId: null, productId, quantity: 1 }],
      stockMovements: [
        { salesOrderId: null, salesRefundId: first, quantity: 1 },
      ],
    });

    const partialOrder = (
      await http
        .post('/api/sales-orders')
        .auth(token, { type: 'bearer' })
        .send({ ...payload, orderNumber: randomUUID() })
        .expect(201)
    ).body as { id: string; items: { id: string }[] };
    const partialRefund = randomUUID();
    await http
      .post(`/api/sales-orders/${partialOrder.id}/refunds`)
      .auth(token, { type: 'bearer' })
      .send({
        refundId: partialRefund,
        items: [{ salesOrderItemId: partialOrder.items[0].id, quantity: 1 }],
      })
      .expect(201);
    expect((await stockOf(productId)).quantity).toBe(1);
    await http
      .delete(`/api/sales-orders/${partialOrder.id}`)
      .auth(token, { type: 'bearer' })
      .expect(200);
    expect((await stockOf(productId)).quantity).toBe(2);
    expect(
      await prisma.salesRefund.findUnique({ where: { id: partialRefund } }),
    ).toMatchObject({ salesOrderId: null });
  });

  it('records all counted lines, then lets an authorized reviewer adjust only discrepancies once', async () => {
    const staff = await registerAndLogin(Role.STAFF);
    const manager = await registerAndLogin(Role.MANAGER);
    const missing = await createProduct(6);
    const matching = await createProduct(3);
    const found = await createProduct();
    const productIds = [missing, matching, found];
    const create = (ids: string[]) =>
      http
        .post('/api/stock-counts')
        .auth(staff.accessToken, { type: 'bearer' })
        .send({ branchId, productIds: ids });
    await create([missing, missing]).expect(400);
    const opened = (await create(productIds).expect(201)).body as {
      id: string;
    };
    const detail = () =>
      http
        .get(`/api/stock-counts/${opened.id}`)
        .auth(staff.accessToken, { type: 'bearer' });
    await detail()
      .expect(200)
      .expect(({ body }) => {
        expect(body).toMatchObject({
          status: 'COUNTING',
          openedBy: { id: staff.id },
        });
        const count = body as { openedBy: object; items: unknown[] };
        expect(count.openedBy).not.toHaveProperty('passwordHash');
        expect(count.items).toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              productId: missing,
              expected: 6,
              counted: null,
            }),
            expect.objectContaining({
              productId: matching,
              expected: 3,
              counted: null,
            }),
            expect.objectContaining({
              productId: found,
              expected: 0,
              counted: null,
            }),
          ]),
        );
      });
    const items = [
      { productId: missing, counted: 0 },
      { productId: matching, counted: 3 },
      { productId: found, counted: 2 },
    ];
    const submit = (lines: typeof items) =>
      http
        .patch(`/api/stock-counts/${opened.id}/submit`)
        .auth(staff.accessToken, { type: 'bearer' })
        .send({ items: lines });
    const review = (accessToken: string, reason: string) =>
      http
        .patch(`/api/stock-counts/${opened.id}/review`)
        .auth(accessToken, { type: 'bearer' })
        .send({ decision: 'RECONCILE', reason });
    await review(manager.accessToken, 'Cycle count').expect(409);
    await submit(items.slice(0, 2)).expect(400);
    await submit(items)
      .expect(200)
      .expect(({ body }) => {
        expect(body).toMatchObject({
          status: 'PENDING_REVIEW',
          submittedById: staff.id,
        });
      });
    await submit([...items].reverse()).expect(200);
    expect((await stockOf(missing)).quantity).toBe(6);
    expect((await stockOf(matching)).quantity).toBe(3);
    expect(
      await prisma.stockMovement.count({ where: { stockCountId: opened.id } }),
    ).toBe(0);
    await review(staff.accessToken, 'Cycle count').expect(403);
    await review(manager.accessToken, '   ').expect(400);
    const reason = 'Shelf and backroom counted together';
    await Promise.all([
      review(manager.accessToken, reason).expect(200),
      review(manager.accessToken, reason).expect(200),
    ]);
    await review(manager.accessToken, 'Changed reason').expect(409);
    await detail()
      .expect(200)
      .expect(({ body }) => {
        expect(body).toMatchObject({
          status: 'RECONCILED',
          reviewedById: manager.id,
          reviewReason: reason,
        });
        expect((body as { items: unknown[] }).items).toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              productId: missing,
              counted: 0,
              variance: -6,
            }),
            expect.objectContaining({
              productId: matching,
              counted: 3,
              variance: 0,
            }),
            expect.objectContaining({
              productId: found,
              counted: 2,
              variance: 2,
            }),
          ]),
        );
      });
    expect((await stockOf(missing)).quantity).toBe(0);
    expect((await stockOf(matching)).quantity).toBe(3);
    expect((await stockOf(found)).quantity).toBe(2);
    const movements = await prisma.stockMovement.findMany({
      where: { stockCountId: opened.id },
    });
    expect(movements).toHaveLength(2);
    expect(movements).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          productId: missing,
          type: 'ADJUSTMENT',
          quantity: 0,
          userId: manager.id,
          note: reason,
        }),
        expect.objectContaining({
          productId: found,
          type: 'ADJUSTMENT',
          quantity: 2,
          userId: manager.id,
          note: reason,
        }),
      ]),
    );
    await http
      .get('/api/stock-counts')
      .query({ search: opened.id, status: 'RECONCILED' })
      .auth(staff.accessToken, { type: 'bearer' })
      .expect(200)
      .expect(({ body }) => {
        expect(body).toEqual([expect.objectContaining({ id: opened.id })]);
      });
  });

  it('rejects the entire reconciliation after intervening stock activity even when the balance returns to its starting value', async () => {
    const first = await createProduct(5);
    const second = await createProduct(7);
    const start = () =>
      http
        .post('/api/stock-counts')
        .auth(token, { type: 'bearer' })
        .send({ branchId, productIds: [first, second] });
    const count = (await start().expect(201)).body as { id: string };
    const move = (type: string) =>
      http
        .post('/api/stock-movements')
        .auth(token, { type: 'bearer' })
        .send({ branchId, productId: second, type, quantity: 2 });
    await move('OUT').expect(201);
    await move('IN').expect(201);
    await http
      .patch(`/api/stock-counts/${count.id}/submit`)
      .auth(token, { type: 'bearer' })
      .send({
        items: [
          { productId: first, counted: 2 },
          { productId: second, counted: 6 },
        ],
      })
      .expect(200);
    const review = (decision: string, reason: string) =>
      http
        .patch(`/api/stock-counts/${count.id}/review`)
        .auth(token, { type: 'bearer' })
        .send({ decision, reason });
    await review('RECONCILE', 'Stock count checked')
      .expect(409)
      .expect(({ body }) => {
        expect(body).toMatchObject({ code: 'STALE_STOCK_COUNT' });
      });
    expect((await stockOf(first)).quantity).toBe(5);
    expect((await stockOf(second)).quantity).toBe(7);
    expect(
      await prisma.stockMovement.count({ where: { stockCountId: count.id } }),
    ).toBe(0);
    const reason = 'A sale and return happened while counting';
    await review('RECOUNT', reason)
      .expect(200)
      .expect(({ body }) => {
        expect(body).toMatchObject({
          status: 'RECOUNT_REQUIRED',
          reviewReason: reason,
        });
      });
    await start()
      .expect(201)
      .expect(({ body }) => {
        expect(body).toMatchObject({ status: 'COUNTING' });
        expect((body as { items: unknown[] }).items).toEqual(
          expect.arrayContaining([
            expect.objectContaining({ productId: first, expected: 5 }),
            expect.objectContaining({ productId: second, expected: 7 }),
          ]),
        );
      });
  });

  it('creates store-scoped purchases and receives partial deliveries with exact, idempotent stock entries', async () => {
    const manager = await registerAndLogin(Role.MANAGER);
    const staff = await registerAndLogin(Role.STAFF);
    const firstProduct = await createProduct(8);
    const secondProduct = await createProduct();
    const unrelatedProduct = await createProduct();
    const supplierInput = {
      storeId,
      name: `Coffee supplier ${randomUUID()}`,
      phone: '02-123-4567',
    };
    const createSupplier = (accessToken: string) =>
      http
        .post('/api/suppliers')
        .auth(accessToken, { type: 'bearer' })
        .send(supplierInput);
    await createSupplier(staff.accessToken).expect(403);
    const supplier = (await createSupplier(manager.accessToken).expect(201))
      .body as { id: string };
    await http
      .patch(`/api/suppliers/${supplier.id}`)
      .auth(staff.accessToken, { type: 'bearer' })
      .send({ phone: null })
      .expect(403);
    await http
      .patch(`/api/suppliers/${supplier.id}`)
      .auth(manager.accessToken, { type: 'bearer' })
      .send({ email: 'deliveries@example.com', phone: null })
      .expect(200)
      .expect(({ body }) => {
        expect(body).toMatchObject({
          email: 'deliveries@example.com',
          phone: null,
        });
      });
    await http
      .patch(`/api/suppliers/${supplier.id}`)
      .auth(manager.accessToken, { type: 'bearer' })
      .send({ name: null })
      .expect(400);

    const orderNumber = randomUUID();
    const items = [
      { productId: firstProduct, quantity: 4, unitCost: 12.34 },
      { productId: secondProduct, quantity: 3, unitCost: 2.99 },
    ];
    const createOrder = (
      accessToken: string,
      changes: Record<string, unknown> = {},
    ) =>
      http
        .post('/api/purchase-orders')
        .auth(accessToken, { type: 'bearer' })
        .send({
          branchId,
          supplierId: supplier.id,
          orderNumber,
          items,
          ...changes,
        });
    await createOrder(staff.accessToken).expect(403);
    await createOrder(manager.accessToken, {
      items: [items[0], items[0]],
    }).expect(400);
    const other = await prisma.store.create({
      data: { name: 'Different purchase store' },
    });
    try {
      const outsideSupplier = await prisma.supplier.create({
        data: { storeId: other.id, name: 'Outside supplier' },
      });
      const outsideProduct = await prisma.product.create({
        data: { storeId: other.id, sku: randomUUID(), name: 'Outside product' },
      });
      await createOrder(manager.accessToken, {
        supplierId: outsideSupplier.id,
      }).expect(403);
      await createOrder(manager.accessToken, {
        items: [{ ...items[0], productId: outsideProduct.id }],
      }).expect(400);
      const order = (await createOrder(manager.accessToken).expect(201))
        .body as { id: string };
      await createOrder(manager.accessToken).expect(409);
      expect((await stockOf(firstProduct)).quantity).toBe(8);
      await http
        .delete(`/api/branches/${branchId}`)
        .auth(token, { type: 'bearer' })
        .expect(409);
      await http
        .patch(`/api/branches/${branchId}`)
        .auth(token, { type: 'bearer' })
        .send({ storeId: other.id })
        .expect(409);
      await http
        .delete(`/api/products/${secondProduct}`)
        .auth(token, { type: 'bearer' })
        .expect(409);

      const detail = () =>
        http
          .get(`/api/purchase-orders/${order.id}`)
          .auth(staff.accessToken, { type: 'bearer' });
      await detail()
        .expect(200)
        .expect(({ body }) => {
          expect(body).toMatchObject({
            status: 'ORDERED',
            totalAmount: '58.33',
            remainingQuantity: 7,
            receipts: [],
          });
        });
      const receive = (
        receiptId: string,
        receivedItems: { productId: string; quantity: number }[],
      ) =>
        http
          .post(`/api/purchase-orders/${order.id}/receipts`)
          .auth(staff.accessToken, { type: 'bearer' })
          .send({ receiptId, items: receivedItems });
      const receiptId = randomUUID();
      await receive(receiptId, [
        { productId: firstProduct, quantity: 2 },
        { productId: unrelatedProduct, quantity: 1 },
      ]).expect(400);
      expect(
        await prisma.purchaseReceipt.findUnique({ where: { id: receiptId } }),
      ).toBeNull();
      expect((await stockOf(firstProduct)).quantity).toBe(8);

      const partial = [
        { productId: firstProduct, quantity: 2 },
        { productId: secondProduct, quantity: 1 },
      ];
      await Promise.all([
        receive(receiptId, partial).expect(201),
        receive(receiptId, [...partial].reverse()).expect(201),
      ]);
      await receive(receiptId, [
        { productId: firstProduct, quantity: 1 },
      ]).expect(409);
      await detail()
        .expect(200)
        .expect(({ body }) => {
          expect(body).toMatchObject({
            status: 'PARTIALLY_RECEIVED',
            remainingQuantity: 4,
            receipts: [{ id: receiptId, receivedById: staff.id }],
          });
        });
      const awaiting = () =>
        http
          .get('/api/purchase-orders')
          .query({ view: 'awaiting', branchId, search: orderNumber })
          .auth(staff.accessToken, { type: 'bearer' });
      await awaiting()
        .expect(200)
        .expect(({ body }) => {
          expect(body).toEqual([
            expect.objectContaining({ id: order.id, remainingQuantity: 4 }),
          ]);
        });
      expect((await stockOf(firstProduct)).quantity).toBe(10);
      expect((await stockOf(secondProduct)).quantity).toBe(1);

      // A valid first line must not survive an over-receipt on the second.
      const rejectedId = randomUUID();
      await receive(rejectedId, [
        { productId: firstProduct, quantity: 1 },
        { productId: secondProduct, quantity: 3 },
      ]).expect(400);
      expect(
        await prisma.purchaseReceipt.findUnique({ where: { id: rejectedId } }),
      ).toBeNull();
      expect(
        await prisma.stockMovement.count({
          where: { purchaseReceiptId: rejectedId },
        }),
      ).toBe(0);
      expect((await stockOf(firstProduct)).quantity).toBe(10);
      expect((await stockOf(secondProduct)).quantity).toBe(1);

      const finalItems = [
        { productId: firstProduct, quantity: 2 },
        { productId: secondProduct, quantity: 2 },
      ];
      const finished = await Promise.all([
        receive(randomUUID(), finalItems),
        receive(randomUUID(), finalItems),
      ]);
      expect(finished.map((response) => response.status).sort()).toEqual([
        201, 409,
      ]);
      await receive(receiptId, partial).expect(201);
      await awaiting().expect(200, []);
      await detail()
        .expect(200)
        .expect(({ body }) => {
          expect(body).toMatchObject({
            status: 'RECEIVED',
            remainingQuantity: 0,
          });
          expect((body as { receipts: unknown[] }).receipts).toHaveLength(2);
        });
      expect((await stockOf(firstProduct)).quantity).toBe(12);
      expect((await stockOf(secondProduct)).quantity).toBe(3);
      const movements = await prisma.stockMovement.findMany({
        where: { purchaseReceipt: { purchaseOrderId: order.id } },
      });
      expect(movements).toHaveLength(4);
      expect(
        movements.filter(
          (movement) => movement.purchaseReceiptId === receiptId,
        ),
      ).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            userId: staff.id,
            type: 'IN',
            branchId,
            productId: firstProduct,
            quantity: 2,
          }),
          expect.objectContaining({
            userId: staff.id,
            type: 'IN',
            branchId,
            productId: secondProduct,
            quantity: 1,
          }),
        ]),
      );
      await http
        .delete(`/api/products/${secondProduct}`)
        .auth(token, { type: 'bearer' })
        .expect(200);
    } finally {
      await prisma.store.delete({ where: { id: other.id } });
    }
  });

  it('saves draft items atomically, respects line permissions, and approves the saved quantities', async () => {
    const manager = await registerAndLogin(Role.MANAGER);
    const staff = await registerAndLogin(Role.STAFF);
    const firstProduct = await createProduct(10);
    const secondProduct = await createProduct(10);
    const draft = await createDraft([{ productId: firstProduct, quantity: 1 }]);
    const existing = {
      id: draft.items[0].id,
      productId: firstProduct,
      quantity: 2,
    };
    const added = { productId: secondProduct, quantity: 3 };
    await prisma.product.update({
      where: { id: firstProduct },
      data: { price: 25 },
    });

    await saveDraftItems(
      draft.id,
      draft.updatedAt,
      [existing, added],
      staff.accessToken,
    ).expect(403);
    await saveDraftItems(
      draft.id,
      draft.updatedAt,
      [added],
      manager.accessToken,
    ).expect(403);
    await saveDraftItems(draft.id, draft.updatedAt, []).expect(400);
    await saveDraftItems(draft.id, draft.updatedAt, [
      existing,
      { productId: randomUUID(), quantity: 2 },
    ]).expect(400);
    const unchanged = await prisma.salesOrder.findUniqueOrThrow({
      where: { id: draft.id },
      include: { items: true },
    });
    expect(unchanged.totalAmount.toNumber()).toBe(10);
    expect(unchanged.items[0].quantity).toBe(1);

    const response = await saveDraftItems(
      draft.id,
      draft.updatedAt,
      [existing, added],
      manager.accessToken,
    ).expect(200);
    const saved = response.body as {
      updatedAt: string;
      totalAmount: string;
      user: unknown;
      items: Array<{ id: string; productId: string; unitPrice: string }>;
    };
    expect(saved.totalAmount).toBe('50');
    expect(saved.items).toContainEqual(
      expect.objectContaining({ ...existing, unitPrice: '10' }),
    );
    expect(saved.user).not.toHaveProperty('passwordHash');
    expect((await stockOf(firstProduct)).quantity).toBe(10);
    expect((await stockOf(secondProduct)).quantity).toBe(10);
    expect(await movementsFor(draft.id)).toEqual([]);

    const newItem = saved.items.find(
      (item) => item.productId === secondProduct,
    )!;
    const revised = await saveDraftItems(draft.id, saved.updatedAt, [
      { ...added, id: newItem.id },
    ]).expect(200);
    expect((revised.body as { totalAmount: string }).totalAmount).toBe('30');
    await changeStatus(
      draft.id,
      SalesOrderStatus.COMPLETED,
      manager.accessToken,
    ).expect(200);
    expect((await stockOf(firstProduct)).quantity).toBe(10);
    expect((await stockOf(secondProduct)).quantity).toBe(7);
    expect(await movementsFor(draft.id)).toEqual([
      { type: 'SALE', quantity: 3 },
    ]);
    await saveDraftItems(draft.id, saved.updatedAt, [existing]).expect(409);
  });

  it('rejects a simultaneous edit based on a superseded draft version', async () => {
    const productId = await createProduct(10);
    const draft = await createDraft([{ productId, quantity: 1 }]);
    const responses = await Promise.all(
      [2, 3].map((quantity) =>
        saveDraftItems(draft.id, draft.updatedAt, [
          { id: draft.items[0].id, productId, quantity },
        ]),
      ),
    );

    expect(responses.map(({ status }) => status).sort()).toEqual([200, 409]);
    const success = responses.find(({ status }) => status === 200)!;
    const conflict = responses.find(({ status }) => status === 409)!;
    expect((conflict.body as { code: string }).code).toBe(
      'DRAFT_ORDER_CHANGED',
    );
    expect(conflict.get('X-Error-Id')).toMatch(/^[\da-f-]{36}$/i);
    const saved = await prisma.salesOrder.findUniqueOrThrow({
      where: { id: draft.id },
      include: { items: true },
    });
    expect(saved.items[0].quantity).toBe(
      (success.body as { items: Array<{ quantity: number }> }).items[0]
        .quantity,
    );
    expect(await movementsFor(draft.id)).toEqual([]);
  });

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

  it('upserts branch-specific reorder rules without changing stock or creating movements', async () => {
    const manager = await registerAndLogin(Role.MANAGER);
    const staff = await registerAndLogin(Role.STAFF);
    const productId = await createProduct(5);
    const secondBranch = await prisma.branch.create({
      data: { storeId: storeId!, name: 'Reorder branch' },
    });
    const uri = '/api/inventory-stock/reorder-rules';
    const first = { productId, branchId, minimum: 5, target: 12 };
    const second = {
      productId,
      branchId: secondBranch.id,
      minimum: 0,
      target: 4,
    };

    await http
      .put(uri)
      .auth(staff.accessToken, { type: 'bearer' })
      .send(first)
      .expect(403);
    await http
      .put(uri)
      .auth(manager.accessToken, { type: 'bearer' })
      .send({ ...first, target: 5 })
      .expect(400);
    await http
      .put(uri)
      .auth(manager.accessToken, { type: 'bearer' })
      .send(first)
      .expect(200);
    await http
      .put(uri)
      .auth(token, { type: 'bearer' })
      .send(second)
      .expect(200);
    await http
      .put(uri)
      .auth(manager.accessToken, { type: 'bearer' })
      .send({ ...first, target: 15 })
      .expect(200);

    const read = await http
      .get(uri)
      .query({ branchId })
      .auth(staff.accessToken, { type: 'bearer' })
      .expect(200);
    const listed = read.body as Array<{
      productId: string;
      branchId: string;
      minimum: number;
      target: number;
    }>;
    expect(listed.filter((rule) => rule.productId === productId)).toEqual([
      expect.objectContaining({ ...first, target: 15 }),
    ]);
    expect(
      await prisma.inventoryReorderRule.count({ where: { productId } }),
    ).toBe(2);
    expect((await stockOf(productId)).quantity).toBe(5);
    expect(
      await prisma.inventoryStock.findUnique({
        where: { productId_branchId: { productId, branchId: secondBranch.id } },
      }),
    ).toBeNull();
    expect(await prisma.stockMovement.count({ where: { productId } })).toBe(0);

    const otherStore = await prisma.store.create({
      data: { name: 'Different reorder store' },
    });
    try {
      const foreignBranch = await prisma.branch.create({
        data: { storeId: otherStore.id, name: 'Different branch' },
      });
      await http
        .put(uri)
        .auth(manager.accessToken, { type: 'bearer' })
        .send({ ...second, branchId: foreignBranch.id })
        .expect(403);
    } finally {
      await prisma.store.delete({ where: { id: otherStore.id } });
    }
  });

  it('filters sales reports at Bangkok midnight and excludes other branches and statuses', async () => {
    const prefix = `REPORT-${randomUUID().slice(0, 8)}`;
    const otherBranch = await prisma.branch.create({
      data: { storeId: storeId!, name: 'Other report branch' },
    });
    const base = {
      storeId: storeId!,
      branchId,
      totalAmount: '19.25',
      status: SalesOrderStatus.REFUNDED,
    };
    const before = new Date('2026-06-30T16:59:59.999Z');
    const first = new Date('2026-06-30T17:00:00.000Z');
    const last = new Date('2026-07-01T16:59:59.999Z');
    const after = new Date('2026-07-01T17:00:00.000Z');
    await prisma.salesOrder.createMany({
      data: [
        { ...base, orderNumber: `${prefix}-before`, createdAt: before },
        { ...base, orderNumber: `${prefix}-first`, createdAt: first },
        {
          ...base,
          orderNumber: `${prefix}-last`,
          createdAt: last,
          status: SalesOrderStatus.COMPLETED,
        },
        { ...base, orderNumber: `${prefix}-after`, createdAt: after },
        {
          ...base,
          orderNumber: `${prefix}-branch`,
          createdAt: last,
          branchId: otherBranch.id,
        },
        {
          ...base,
          orderNumber: `UNRELATED-${randomUUID().slice(0, 8)}`,
          createdAt: last,
        },
      ],
    });
    const filters = {
      startDate: '2026-07-01',
      endDate: '2026-07-01',
      branchId,
      search: prefix,
    };
    const uri = '/api/sales-orders/report';
    const report = await http
      .get(uri)
      .auth(token, { type: 'bearer' })
      .query(filters)
      .expect(200);
    const rows = report.body as Array<{
      orderNumber: string;
      totalAmount: string;
      refundAmount: string;
    }>;
    expect(
      rows.map(({ orderNumber, totalAmount, refundAmount }) => [
        orderNumber,
        totalAmount,
        refundAmount,
      ]),
    ).toEqual([
      [`${prefix}-last`, '19.25', '0.00'],
      [`${prefix}-first`, '19.25', '19.25'],
    ]);
    const filtered = await http
      .get(uri)
      .auth(token, { type: 'bearer' })
      .query({ ...filters, status: 'REFUNDED' })
      .expect(200);
    expect(filtered.body).toHaveLength(1);
    await http
      .get(uri)
      .auth(token, { type: 'bearer' })
      .query({ ...filters, startDate: '2026-02-30' })
      .expect(400);
    await http
      .get(uri)
      .auth(token, { type: 'bearer' })
      .query({ ...filters, startDate: '2026-07-02' })
      .expect(400);
  });

  it('enforces transfer permissions and records exactly two movements under simultaneous receipts', async () => {
    const staff = await registerAndLogin(Role.STAFF);
    const manager = await registerAndLogin(Role.MANAGER);
    const destination = await prisma.branch.create({
      data: { storeId: storeId!, name: 'Receiving branch' },
    });
    const productId = await createProduct(12);
    const input = {
      sourceBranchId: branchId,
      destinationBranchId: destination.id,
      productId,
      quantity: 5,
    };
    const uri = '/api/stock-transfers';
    await http
      .post(uri)
      .auth(staff.accessToken, { type: 'bearer' })
      .send({ ...input, destinationBranchId: branchId })
      .expect(400);
    const created = await http
      .post(uri)
      .auth(staff.accessToken, { type: 'bearer' })
      .send(input)
      .expect(201);
    const { id, status, requestedById } = created.body as {
      id: string;
      status: string;
      requestedById: string;
    };
    expect(status).toBe('REQUESTED');
    expect(requestedById).toBe(staff.id);
    await http
      .patch(`${uri}/${id}/approve`)
      .auth(staff.accessToken, { type: 'bearer' })
      .expect(403);
    await http
      .patch(`${uri}/${id}/receive`)
      .auth(staff.accessToken, { type: 'bearer' })
      .expect(409);
    const approved = await http
      .patch(`${uri}/${id}/approve`)
      .auth(manager.accessToken, { type: 'bearer' })
      .expect(200);
    expect(approved.body).toMatchObject({
      status: 'APPROVED',
      approvedById: manager.id,
    });
    expect((await stockOf(productId)).quantity).toBe(12);
    expect(
      await prisma.stockMovement.count({ where: { stockTransferId: id } }),
    ).toBe(0);

    const receipts = await Promise.all(
      [staff, manager].map((user) =>
        http
          .patch(`${uri}/${id}/receive`)
          .auth(user.accessToken, { type: 'bearer' })
          .expect(200),
      ),
    );
    const receipt = receipts[0].body as {
      receivedById: string;
      status: string;
    };
    expect(receipt.status).toBe('RECEIVED');
    expect(receipts[1].body).toMatchObject({
      receivedById: receipt.receivedById,
      status: 'RECEIVED',
    });
    const movements = await prisma.stockMovement.findMany({
      where: { stockTransferId: id },
      select: { branchId: true, type: true, quantity: true, userId: true },
    });
    expect(movements).toHaveLength(2);
    expect(movements).toEqual(
      expect.arrayContaining([
        { branchId, type: 'OUT', quantity: 5, userId: receipt.receivedById },
        {
          branchId: destination.id,
          type: 'IN',
          quantity: 5,
          userId: receipt.receivedById,
        },
      ]),
    );
    expect((await stockOf(productId)).quantity).toBe(7);
    expect(
      (
        await prisma.inventoryStock.findUniqueOrThrow({
          where: {
            productId_branchId: { productId, branchId: destination.id },
          },
        })
      ).quantity,
    ).toBe(5);
  });

  it('keeps an approved transfer and both balances unchanged when stock runs short before receipt', async () => {
    const destination = await prisma.branch.create({
      data: { storeId: storeId!, name: 'Transfer rollback branch' },
    });
    const productId = await createProduct(5);
    const uri = '/api/stock-transfers';
    const created = await http
      .post(uri)
      .auth(token, { type: 'bearer' })
      .send({
        sourceBranchId: branchId,
        destinationBranchId: destination.id,
        productId,
        quantity: 4,
      })
      .expect(201);
    const { id } = created.body as { id: string };
    await http
      .patch(`${uri}/${id}/approve`)
      .auth(token, { type: 'bearer' })
      .expect(200);
    await http
      .post('/api/stock-movements')
      .auth(token, { type: 'bearer' })
      .send({ productId, branchId, type: 'OUT', quantity: 3 })
      .expect(201);
    await http
      .patch(`${uri}/${id}/receive`)
      .auth(token, { type: 'bearer' })
      .expect(400);
    expect((await stockOf(productId)).quantity).toBe(2);
    expect(
      await prisma.inventoryStock.findUnique({
        where: { productId_branchId: { productId, branchId: destination.id } },
      }),
    ).toBeNull();
    expect(
      await prisma.stockMovement.count({ where: { stockTransferId: id } }),
    ).toBe(0);
    const transfer = await prisma.stockTransfer.findUniqueOrThrow({
      where: { id },
    });
    expect(transfer.status).toBe('APPROVED');
    expect(transfer.receivedAt).toBeNull();
  });

  it('receives all transfer lines atomically and lets managers cancel unreceived transfers', async () => {
    const staff = await registerAndLogin(Role.STAFF);
    const manager = await registerAndLogin(Role.MANAGER);
    const destination = await prisma.branch.create({
      data: { storeId: storeId!, name: 'Multi-item destination' },
    });
    const productIds = [await createProduct(10), await createProduct(10)].sort(
      (a, b) => a.localeCompare(b),
    );
    const items = productIds.map((productId, index) => ({
      productId,
      quantity: index + 2,
    }));
    const input = {
      sourceBranchId: branchId,
      destinationBranchId: destination.id,
      items,
    };
    const uri = '/api/stock-transfers';
    const queue = http.post(uri).auth(staff.accessToken, { type: 'bearer' });
    await queue.send({ ...input, items: [items[0], items[0]] }).expect(400);
    const created = await http
      .post(uri)
      .auth(staff.accessToken, { type: 'bearer' })
      .send(input)
      .expect(201);
    const transfer = created.body as {
      id: string;
      items: Array<{ productId: string }>;
      status: string;
    };
    expect(
      transfer.items
        .map((item) => item.productId)
        .sort((a, b) => a.localeCompare(b)),
    ).toEqual([...productIds].sort((a, b) => a.localeCompare(b)));
    await http
      .patch(`${uri}/${transfer.id}/approve`)
      .auth(manager.accessToken, { type: 'bearer' })
      .expect(200);

    await http
      .post('/api/stock-movements')
      .auth(token, { type: 'bearer' })
      .send({ branchId, productId: productIds[1], type: 'OUT', quantity: 9 })
      .expect(201);
    await http
      .patch(`${uri}/${transfer.id}/receive`)
      .auth(staff.accessToken, { type: 'bearer' })
      .expect(400);
    expect((await stockOf(productIds[0])).quantity).toBe(10);
    expect(
      await prisma.inventoryStock.count({
        where: { branchId: destination.id },
      }),
    ).toBe(0);
    expect(
      await prisma.stockMovement.count({
        where: { stockTransferId: transfer.id },
      }),
    ).toBe(0);
    expect(
      (
        await prisma.stockTransfer.findUniqueOrThrow({
          where: { id: transfer.id },
        })
      ).status,
    ).toBe('APPROVED');

    await http
      .post('/api/stock-movements')
      .auth(token, { type: 'bearer' })
      .send({ branchId, productId: productIds[1], type: 'IN', quantity: 4 })
      .expect(201);
    await http
      .patch(`${uri}/${transfer.id}/receive`)
      .auth(staff.accessToken, { type: 'bearer' })
      .expect(200);
    await http
      .patch(`${uri}/${transfer.id}/cancel`)
      .auth(manager.accessToken, { type: 'bearer' })
      .expect(409);
    const entries = await prisma.stockMovement.findMany({
      where: { stockTransferId: transfer.id },
      select: { branchId: true, productId: true, quantity: true, type: true },
    });
    expect(entries).toHaveLength(4);
    expect(entries).toEqual(
      expect.arrayContaining(
        items.flatMap(({ productId, quantity }) => [
          { branchId, productId, quantity, type: 'OUT' },
          { branchId: destination.id, productId, quantity, type: 'IN' },
        ]),
      ),
    );

    const pending = await http
      .post(uri)
      .auth(staff.accessToken, { type: 'bearer' })
      .send({
        ...input,
        items: items.map((item) => ({ ...item, quantity: 1 })),
      })
      .expect(201);
    const { id } = pending.body as { id: string };
    await http
      .patch(`${uri}/${id}/approve`)
      .auth(manager.accessToken, { type: 'bearer' })
      .expect(200);
    await http
      .patch(`${uri}/${id}/cancel`)
      .auth(staff.accessToken, { type: 'bearer' })
      .expect(403);
    await http
      .patch(`${uri}/${id}/cancel`)
      .auth(manager.accessToken, { type: 'bearer' })
      .expect(200);
    const replay = await http
      .patch(`${uri}/${id}/cancel`)
      .auth(token, { type: 'bearer' })
      .expect(200);
    expect(replay.body).toMatchObject({
      status: 'CANCELLED',
      cancelledById: manager.id,
    });
    await http
      .patch(`${uri}/${id}/receive`)
      .auth(staff.accessToken, { type: 'bearer' })
      .expect(409);
    expect(
      await prisma.stockMovement.count({ where: { stockTransferId: id } }),
    ).toBe(0);
    expect((await stockOf(productIds[0])).quantity).toBe(8);
    expect((await stockOf(productIds[1])).quantity).toBe(2);
  });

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

  it('verifies Wave 1-4 features end-to-end (store settings, PO cancel/archival, self-lockout, token family, error lookup, COGS)', async () => {
    // 1. Store currency & timezone persistence
    const updatedStore = await http
      .patch(`/api/stores/${storeId}`)
      .auth(token, { type: 'bearer' })
      .send({ currency: 'thb', timezone: 'Asia/Bangkok' })
      .expect(200);
    expect(updatedStore.body).toMatchObject({
      currency: 'THB',
      timezone: 'Asia/Bangkok',
    });

    // 2. Owner self-lockout guard
    await http
      .patch(`/api/users/${userId}`)
      .auth(token, { type: 'bearer' })
      .send({ isBanned: true })
      .expect(400);
    await http
      .delete(`/api/users/${userId}`)
      .auth(token, { type: 'bearer' })
      .expect(400);

    // 3. PO cancellation unblocks product & supplier archival
    const supplierRes = await http
      .post('/api/suppliers')
      .auth(token, { type: 'bearer' })
      .send({ storeId, name: `Cancel Supplier ${randomUUID()}` })
      .expect(201);
    const supplierId = (supplierRes.body as { id: string }).id;
    const prodId = await createProduct(5);
    const poRes = await http
      .post('/api/purchase-orders')
      .auth(token, { type: 'bearer' })
      .send({
        orderNumber: `PO-CANCEL-${randomUUID().slice(0, 8)}`,
        branchId,
        supplierId,
        items: [{ productId: prodId, quantity: 4, unitCost: 3.5 }],
      })
      .expect(201);
    const poId = (poRes.body as { id: string }).id;

    // Supplier & product blocked while PO is open
    await http
      .delete(`/api/suppliers/${supplierId}`)
      .auth(token, { type: 'bearer' })
      .expect(409);
    await http
      .delete(`/api/products/${prodId}`)
      .auth(token, { type: 'bearer' })
      .expect(409);

    // Cancel PO -> archival now succeeds
    await http
      .patch(`/api/purchase-orders/${poId}/cancel`)
      .auth(token, { type: 'bearer' })
      .send({ reason: 'Vendor discontinued item' })
      .expect(200);
    await http
      .delete(`/api/suppliers/${supplierId}`)
      .auth(token, { type: 'bearer' })
      .expect(200);
    await http
      .delete(`/api/products/${prodId}`)
      .auth(token, { type: 'bearer' })
      .expect(200);

    // 4. Refresh token family reuse detection + password change
    const email = `hardening-${randomUUID()}@example.com`;
    const initialPassword = 'password123';
    const reg = await http
      .post('/api/auth/register')
      .send({ email, password: initialPassword })
      .expect(201);
    const rt1 = (reg.body as { refreshToken: string }).refreshToken;
    const acc1 = (reg.body as { accessToken: string }).accessToken;
    const rotated = await http
      .post('/api/auth/refresh')
      .send({ refreshToken: rt1 })
      .expect(201);
    const rt2 = (rotated.body as { refreshToken: string }).refreshToken;
    // Tabs that refresh together may use a token for 30 seconds after it is replaced.
    // Replaying rt1 later revokes the entire family (including rt2).
    await prisma.refreshToken.updateMany({
      where: { user: { email }, revokedAt: { not: null } },
      data: { revokedAt: new Date(Date.now() - 31_000) },
    });
    await http
      .post('/api/auth/refresh')
      .send({ refreshToken: rt1 })
      .expect(401);
    await http
      .post('/api/auth/refresh')
      .send({ refreshToken: rt2 })
      .expect(401);

    // The access tokens of the ended session stop working too.
    const change = {
      currentPassword: initialPassword,
      newPassword: 'newpassword456',
    };
    await http
      .patch('/api/auth/password')
      .auth(acc1, { type: 'bearer' })
      .send(change)
      .expect(401);
    const signedIn = await http
      .post('/api/auth/login')
      .send({ email, password: initialPassword })
      .expect(201);
    const changed = await http
      .patch('/api/auth/password')
      .auth((signedIn.body as { accessToken: string }).accessToken, {
        type: 'bearer',
      })
      .send(change)
      .expect(200);
    expect((changed.body as { accessToken: string }).accessToken).toBeTruthy();

    // 5. COGS / Gross Margin in branch-performance
    const today = new Date().toISOString().slice(0, 10);
    const perf = await http
      .get('/api/statistics/branch-performance')
      .query({ startDate: today, endDate: today, storeId })
      .auth(token, { type: 'bearer' })
      .expect(200);
    const branches = (
      perf.body as {
        branches: Array<{
          id: string;
          cogs: string;
          grossProfit: string;
          grossMarginPct: string;
        }>;
      }
    ).branches;
    expect(branches.length).toBeGreaterThan(0);
    expect(branches[0]).toEqual(
      expect.objectContaining({
        cogs: expect.any(String) as unknown,
        grossProfit: expect.any(String) as unknown,
        grossMarginPct: expect.any(String) as unknown,
      }),
    );

    // 6. Owner API error log lookup endpoint
    const errRes = await http
      .get('/api/activity/errors')
      .query({ limit: 5 })
      .auth(token, { type: 'bearer' })
      .expect(200);
    expect(Array.isArray((errRes.body as { entries: unknown[] }).entries)).toBe(
      true,
    );
  });

  it('verifies Phase 2 features end-to-end (CSV bulk import, WAC on PO receipt, tax/discount/payment checkout, cash shift reconciliation, X-Request-Id & health)', async () => {
    // 1. Enriched /api/health & X-Request-Id header
    const healthRes = await http
      .get('/api/health')
      .set('X-Request-Id', 'e2e-phase2-req')
      .expect(200);
    expect(healthRes.headers['x-request-id']).toBe('e2e-phase2-req');
    expect(healthRes.body).toMatchObject({
      status: 'ok',
      database: 'ok',
      nodeVersion: expect.any(String) as unknown,
      memoryRssMb: expect.any(Number) as unknown,
    });

    // 2. CSV bulk product import (dry-run + transactional import with opening stock)
    const sku = `IMP-${randomUUID().slice(0, 8)}`;
    const barcode = '00' + randomUUID();
    const dryRun = await http
      .post('/api/products/import')
      .auth(token, { type: 'bearer' })
      .send({
        storeId,
        branchId,
        dryRun: true,
        rows: [
          {
            sku,
            name: 'Imported Espresso',
            price: 100,
            cost: 40,
            categoryName: 'Import Coffee',
            openingStock: 10,
          },
          { sku, name: 'Duplicate Row', price: 90, cost: 30 },
        ],
      })
      .expect(201);
    expect(dryRun.body).toMatchObject({
      dryRun: true,
      validCount: 1,
      errorCount: 1,
      createdCount: 0,
    });
    expect(await prisma.product.count({ where: { storeId, sku } })).toBe(0);

    const committed = await http
      .post('/api/products/import')
      .auth(token, { type: 'bearer' })
      .send({
        storeId,
        branchId,
        dryRun: false,
        rows: [
          {
            sku,
            barcode,
            name: 'Imported Espresso',
            price: 100,
            cost: 40,
            categoryName: 'Import Coffee',
            openingStock: 10,
          },
        ],
      })
      .expect(201);
    expect(committed.body).toMatchObject({
      dryRun: false,
      createdCount: 1,
      errorCount: 0,
    });

    const importedProduct = await prisma.product.findFirstOrThrow({
      where: { storeId, sku },
    });
    expect(importedProduct.barcode).toBe(barcode);
    const collision = await http
      .post('/api/products/import')
      .auth(token, { type: 'bearer' })
      .send({
        storeId,
        rows: [
          { sku: sku + '-unique', name: 'Valid', price: 1 },
          { sku: sku + '-collision', barcode, name: 'Taken', price: 1 },
          { sku: sku.toLowerCase(), barcode, name: 'Duplicate', price: 1 },
        ],
      })
      .expect(201);
    expect(collision.body).toMatchObject({
      validCount: 1,
      errorCount: 2,
      createdCount: 0,
      errors: [
        { row: 2, message: 'Barcode already exists in this store' },
        { row: 3 },
      ],
    });
    expect(
      await prisma.product.count({ where: { storeId, sku: sku + '-unique' } }),
    ).toBe(0);

    // 3. Weighted Average Cost (WAC) on Purchase Order receipt
    // Existing: 10 units @ 40.00 -> Receive: 10 units @ 60.00 -> New WAC = 50.00
    const wacSupplier = (
      await http
        .post('/api/suppliers')
        .auth(token, { type: 'bearer' })
        .send({ storeId, name: `WAC Supplier ${randomUUID().slice(0, 6)}` })
        .expect(201)
    ).body as { id: string };
    const wacPo = (
      await http
        .post('/api/purchase-orders')
        .auth(token, { type: 'bearer' })
        .send({
          orderNumber: `PO-WAC-${randomUUID().slice(0, 8)}`,
          branchId,
          supplierId: wacSupplier.id,
          items: [
            { productId: importedProduct.id, quantity: 10, unitCost: 60 },
          ],
        })
        .expect(201)
    ).body as { id: string };
    await http
      .post(`/api/purchase-orders/${wacPo.id}/receipts`)
      .auth(token, { type: 'bearer' })
      .send({
        receiptId: randomUUID(),
        items: [{ productId: importedProduct.id, quantity: 10 }],
      })
      .expect(201);

    const updatedProd = await prisma.product.findUniqueOrThrow({
      where: { id: importedProduct.id },
    });
    expect(Number(updatedProd.cost)).toBe(50);

    // 4. Open Cash Shift -> Complete CASH Sale with discount & VAT -> Close Shift & Reconcile
    const shiftRes = await http
      .post('/api/cash-shifts/open')
      .auth(token, { type: 'bearer' })
      .send({ branchId, openingFloat: 1000, note: 'E2E shift' })
      .expect(201);
    const shiftId = (shiftRes.body as { id: string }).id;

    // Duplicate open shift on same branch rejected with 409
    await http
      .post('/api/cash-shifts/open')
      .auth(token, { type: 'bearer' })
      .send({ branchId, openingFloat: 500 })
      .expect(409);

    // Sale: 2 x 100 = 200 subtotal, -20 discount = 180 taxable, 7% VAT = 12.60 -> 192.60 total
    const saleRes = await http
      .post('/api/sales-orders')
      .auth(token, { type: 'bearer' })
      .send({
        orderNumber: `POS-TAX-${randomUUID().slice(0, 8)}`,
        status: 'COMPLETED',
        storeId,
        branchId,
        paymentMethod: 'CASH',
        discountAmount: 20,
        taxRate: 7,
        items: [{ productId: importedProduct.id, quantity: 2 }],
      })
      .expect(201);
    expect(saleRes.body).toMatchObject({
      paymentMethod: 'CASH',
      subtotal: '200',
      discountAmount: '20',
      taxAmount: '12.6',
      totalAmount: '192.6',
    });

    // Close shift: expected = 1000 + 192.60 = 1192.60; counted = 1190 -> variance = -2.60
    const closedShift = await http
      .patch(`/api/cash-shifts/${shiftId}/close`)
      .auth(token, { type: 'bearer' })
      .send({ countedCash: 1190, note: 'E2E close' })
      .expect(200);
    expect(closedShift.body).toMatchObject({
      status: 'CLOSED',
      expectedCash: '1192.6',
      countedCash: '1190',
      variance: '-2.6',
    });
  });

  it('deducts a repeated SKU once per basket and rolls back the losing reversed basket', async () => {
    const a = await createProduct(3);
    const b = await createProduct(5);
    const items = [
      { productId: a, quantity: 1 },
      { productId: b, quantity: 2 },
      { productId: a, quantity: 2 },
    ];
    const submit = (lines: typeof items) =>
      http
        .post('/api/sales-orders')
        .auth(token, { type: 'bearer' })
        .send({
          storeId,
          branchId,
          orderNumber: randomUUID(),
          items: lines,
          payments: [{ method: 'CASH', amount: 50 }],
        });
    const responses = await Promise.all([
      submit(items),
      submit([items[1], items[2], items[0]]),
    ]);
    expect(responses.map((r) => r.status).sort()).toEqual([201, 400]);
    const productId = { in: [a, b] };
    const balances = await prisma.inventoryStock.findMany({
      where: { branchId, productId },
    });
    expect(balances.find((s) => s.productId === a)?.quantity).toBe(0);
    expect(balances.find((s) => s.productId === b)?.quantity).toBe(3);
    const movements = await prisma.stockMovement.findMany({
      where: { branchId, productId },
    });
    expect(movements.map((m) => m.quantity).sort()).toEqual([1, 2, 2]);
    const where = { storeId: storeId!, items: { some: { productId } } };
    expect(await prisma.salesOrder.count({ where })).toBe(1);
    expect(
      await prisma.salesOrderPayment.count({ where: { salesOrder: where } }),
    ).toBe(1);
  });
});
