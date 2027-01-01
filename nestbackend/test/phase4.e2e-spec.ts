import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { ExpressAdapter } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import * as bcrypt from 'bcryptjs';
import * as classTransformer from 'class-transformer';
import * as classValidator from 'class-validator';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { ApiExceptionFilter } from '../src/common/filters/api-exception.filter';
import {
  ExpenseCategory,
  PaymentMethod,
  Role,
  SalesOrderStatus,
} from '../src/generated/prisma/enums';
import { PrismaService } from '../src/prisma/prisma.service';

const databaseUrl = process.env.STOREPILOT_TEST_DATABASE_URL;
const describeWithDatabase = databaseUrl ? describe : describe.skip;

describeWithDatabase('Phase 4 & 5 operations (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let http: ReturnType<typeof request>;
  let ownerToken: string;
  let storeId: string;
  let branchId: string;
  let userId: string;

  beforeAll(async () => {
    if (!databaseUrl || !new URL(databaseUrl).pathname.endsWith('_test')) {
      throw new Error('Use a disposable PostgreSQL database named *_test');
    }
    process.env.DATABASE_URL = databaseUrl;
    process.env.JWT_SECRET = randomUUID();
    process.env.THROTTLE_DISABLED = 'true';

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication(new ExpressAdapter());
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

    const suffix = randomUUID().slice(0, 8);
    const store = await prisma.store.create({
      data: {
        name: `Phase4 Store ${suffix}`,
        code: `P4-${suffix}`,
        currency: 'USD',
        timezone: 'Asia/Bangkok',
      },
    });
    storeId = store.id;

    const branch = await prisma.branch.create({
      data: {
        name: `Phase4 Branch ${suffix}`,
        code: `B4-${suffix}`,
        storeId,
      },
    });
    branchId = branch.id;

    const email = `owner-p4-${suffix}@storepilot.local`;
    const password = 'Password123!';
    const user = await prisma.user.create({
      data: {
        email,
        passwordHash: await bcrypt.hash(password, 10),
        name: 'Phase4 Owner',
        role: Role.OWNER,
        storeId,
        branchId,
      },
    });
    userId = user.id;

    const loginRes = await http
      .post('/api/auth/login')
      .send({ email, password })
      .expect(201);
    ownerToken = (loginRes.body as { accessToken: string }).accessToken;
  });

  afterAll(async () => {
    if (prisma && storeId) {
      await prisma.webhookDelivery.deleteMany({
        where: { webhookEndpoint: { storeId } },
      });
      await prisma.webhookEndpoint.deleteMany({ where: { storeId } });
      await prisma.giftCardTransaction.deleteMany({
        where: { giftCard: { storeId } },
      });
      await prisma.giftCard.deleteMany({ where: { storeId } });
      await prisma.cashShiftMovement.deleteMany({
        where: { cashShift: { branchId } },
      });
      await prisma.cashShift.deleteMany({ where: { branchId } });
      await prisma.expense.deleteMany({ where: { storeId } });
      await prisma.activityEvent.deleteMany({ where: { storeId } });
      await prisma.stockMovement.deleteMany({ where: { branchId } });
      await prisma.salesOrderPayment.deleteMany({
        where: { salesOrder: { storeId } },
      });
      await prisma.salesOrderItem.deleteMany({
        where: { salesOrder: { storeId } },
      });
      await prisma.salesOrder.deleteMany({ where: { storeId } });
      await prisma.productBundleItem.deleteMany({
        where: { bundleProduct: { storeId } },
      });
      await prisma.inventoryStock.deleteMany({ where: { branchId } });
      await prisma.product.deleteMany({ where: { storeId } });
      await prisma.category.deleteMany({ where: { storeId } });
      await prisma.refreshToken.deleteMany({ where: { userId } });
      await prisma.user.deleteMany({ where: { id: userId } });
      await prisma.branch.deleteMany({ where: { id: branchId } });
      await prisma.store.deleteMany({ where: { id: storeId } });
    }
    if (app) {
      await app.close();
    }
  });

  it('replays isolated category HTTP contracts in the frontend adapter', async () => {
    const path = '/api/categories';
    const auth = 'Bearer ' + ownerToken;
    const other = randomUUID();
    const input = { name: 'Tea', storeId };
    const empty = await http.get(path).set('Authorization', auth).expect(200);
    const created = await http
      .post(path)
      .set('Authorization', auth)
      .send(input)
      .expect(201);
    const id = (created.body as { id: string }).id;
    const list = await http.get(path).set('Authorization', auth).expect(200);
    const invalid = await http
      .post(path)
      .set('Authorization', auth)
      .send({ storeId: 'bad', name: 'Tea' })
      .expect(400);
    const denied = await http
      .post(path)
      .set('Authorization', auth)
      .send({ ...input, storeId: other })
      .expect(403);
    const edited = await http
      .patch(path + '/' + id)
      .set('Authorization', auth)
      .send({ name: 'Coffee' })
      .expect(200);
    const removed = await http
      .delete(path + '/' + id)
      .set('Authorization', auth)
      .expect(200);

    // Explicitly project only the synthetic fields consumed by this journey.
    const responses = [
      empty,
      created,
      list,
      invalid,
      denied,
      edited,
      removed,
    ].map((res) => ({
      status: res.status,
      body: res.body as unknown,
      reference: res.get('X-Error-Id'),
    }));
    const capture = JSON.stringify({ storeId, other, responses }, [
      'storeId',
      'other',
      'responses',
      'status',
      'body',
      'reference',
      'id',
      'name',
      'description',
      'createdAt',
      'updatedAt',
      'statusCode',
      'code',
      'message',
      'path',
      'timestamp',
    ]);
    expect(capture).not.toContain(ownerToken);
    const result = execFileSync(
      process.execPath,
      [
        '--experimental-strip-types',
        resolve(__dirname, '../../scripts/api-consumer.mjs'),
      ],
      { input: capture, encoding: 'utf8', timeout: 10000 },
    );
    expect(result.trim()).toBe('7 responses verified, drift rejected');
  }, 20000);

  it('tracks operating expenses and surfaces Net Profit in branch performance & executive summary', async () => {
    const today = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Bangkok',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
    const created = await http
      .post('/api/expenses')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        storeId,
        branchId,
        category: ExpenseCategory.RENT,
        amount: 250,
        description: 'E2E Rent',
      })
      .expect(201);
    const expenseId = (created.body as { id: string }).id;

    const list = await http
      .get(`/api/expenses?storeId=${storeId}&category=RENT`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
    expect(
      (list.body as Array<{ id: string }>).some((e) => e.id === expenseId),
    ).toBe(true);

    const perf = await http
      .get(
        `/api/statistics/branch-performance?startDate=${today}&endDate=${today}&storeId=${storeId}`,
      )
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
    const branchRow = (
      perf.body as {
        branches: Array<{ id: string; operatingExpenses: string }>;
      }
    ).branches.find((b) => b.id === branchId);
    expect(Number(branchRow?.operatingExpenses)).toBe(250);

    const exec = await http
      .get(`/api/statistics/executive-summary?storeId=${storeId}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
    expect((exec.body as { operatingExpenses: number }).operatingExpenses).toBe(
      250,
    );

    await http
      .get(`/api/statistics/alerts?storeId=${storeId}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
  });

  it('handles bundle kit stock deduction/restoration and split-tender cash shift reconciliation', async () => {
    const suffix = randomUUID().slice(0, 6);
    const comp = await http
      .post('/api/products')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        name: 'Bean Pack',
        sku: `COMP-${suffix}`,
        price: 10,
        cost: 4,
        storeId,
      })
      .expect(201);
    const compId = (comp.body as { id: string }).id;

    await http
      .post('/api/inventory-stock')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ productId: compId, branchId, quantity: 20 })
      .expect(201);

    const bundle = await http
      .post('/api/products')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        name: 'Twin Pack Bundle',
        sku: `BND-${suffix}`,
        price: 18,
        cost: 8,
        storeId,
        isBundle: true,
        bundleComponents: [{ componentProductId: compId, quantity: 2 }],
      })
      .expect(201);
    const bundleId = (bundle.body as { id: string }).id;

    const shiftRes = await http
      .post('/api/cash-shifts/open')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ branchId, openingFloat: 100 })
      .expect(201);
    const shiftId = (shiftRes.body as { id: string }).id;

    const orderRes = await http
      .post('/api/sales-orders')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        orderNumber: `SPLIT-${suffix}`,
        status: SalesOrderStatus.COMPLETED,
        storeId,
        branchId,
        paymentMethod: PaymentMethod.CASH,
        payments: [
          { method: PaymentMethod.CASH, amount: 10 },
          { method: PaymentMethod.QR, amount: 8 },
        ],
        items: [{ productId: bundleId, quantity: 1 }],
      })
      .expect(201);
    const orderId = (orderRes.body as { id: string }).id;

    // Component stock deducted by 1 * 2 = 2 (20 -> 18)
    const afterSale = await prisma.inventoryStock.findUniqueOrThrow({
      where: { productId_branchId: { productId: compId, branchId } },
    });
    expect(afterSale.quantity).toBe(18);

    // Order detail includes split payments
    const detailRes = await http
      .get(`/api/sales-orders/${orderId}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
    expect((detailRes.body as { payments: unknown[] }).payments).toHaveLength(
      2,
    );

    // Close shift: expected cash = 100 float + 10 cash split = 110 (not 118)
    const closedShift = await http
      .patch(`/api/cash-shifts/${shiftId}/close`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ countedCash: 110 })
      .expect(200);
    expect(
      Number((closedShift.body as { expectedCash: string }).expectedCash),
    ).toBe(110);
    expect(Number((closedShift.body as { variance: string }).variance)).toBe(0);

    // Cancel order restores bundle component stock (18 -> 20)
    await http
      .patch(`/api/sales-orders/${orderId}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ status: SalesOrderStatus.CANCELLED })
      .expect(200);

    const afterCancel = await prisma.inventoryStock.findUniqueOrThrow({
      where: { productId_branchId: { productId: compId, branchId } },
    });
    expect(afterCancel.quantity).toBe(20);
  });

  it('replays a concurrent redemption once, rejects changed intent, overspend and expiry', async () => {
    const code = randomUUID().toUpperCase();
    const post = (route: string, body: object) =>
      http
        .post('/api/gift-cards' + route)
        .auth(ownerToken, { type: 'bearer' })
        .send({ storeId, code, ...body });
    const issued = await post('', { initialBalance: 20 }).expect(201);
    const giftCardId = (issued.body as { id: string }).id;
    const redemptionId = randomUUID();
    const redeem = (id: string, amount = 8) =>
      post('/redeem', { redemptionId: id, amount });
    await Promise.all([
      redeem(redemptionId).expect(201),
      redeem(redemptionId).expect(201),
    ]);
    await redeem(redemptionId, 7).expect(409);
    const race = await Promise.all([
      redeem(randomUUID()),
      redeem(randomUUID()),
    ]);
    expect(race.map((r) => r.status).sort()).toEqual([201, 400]);
    const card = await prisma.giftCard.update({
      where: { id: giftCardId },
      data: { expiresAt: new Date(0) },
    });
    expect(card.balance.toNumber()).toBe(4);
    await redeem(randomUUID(), 1).expect(400);
    await redeem(redemptionId).expect(201);
    expect(
      await prisma.giftCardTransaction.count({
        where: { giftCardId, type: 'REDEEM' },
      }),
    ).toBe(2);
  });

  it('issues/redeems/adjusts gift cards and manages webhook endpoints', async () => {
    const suffix = randomUUID().slice(0, 6);
    const gcRes = await http
      .post('/api/gift-cards')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ storeId, code: `GC-${suffix}`, initialBalance: 50 })
      .expect(201);
    const gcId = (gcRes.body as { id: string }).id;

    const redeemed = await http
      .post('/api/gift-cards/redeem')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ storeId, code: `GC-${suffix}`, amount: 15 })
      .expect(201);
    expect(Number((redeemed.body as { balance: string }).balance)).toBe(35);

    const adjusted = await http
      .post(`/api/gift-cards/${gcId}/adjust`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ amount: 10, note: 'Store credit' })
      .expect(201);
    expect(Number((adjusted.body as { balance: string }).balance)).toBe(45);

    const whRes = await http
      .post('/api/webhooks')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        storeId,
        url: 'https://example.com/webhooks/e2e',
        events: ['SALE_COMPLETED'],
      })
      .expect(201);
    const whId = (whRes.body as { id: string }).id;

    await http
      .get(`/api/webhooks/${whId}/deliveries`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);

    await http
      .delete(`/api/webhooks/${whId}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
  });
});
