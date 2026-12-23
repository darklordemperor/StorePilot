import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import type { INestApplicationContext } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AppModule } from '../src/app.module';
import { CustomersService } from '../src/customers/customers.service';
import { PaymentMethod, Role } from '../src/generated/prisma/enums';
import { PrismaService } from '../src/prisma/prisma.service';
import { SalesOrdersService } from '../src/sales-orders/sales-orders.service';

const databaseUrl = process.env.STOREPILOT_TEST_DATABASE_URL;
const describeWithDatabase = databaseUrl ? describe : describe.skip;

jest.setTimeout(30_000);

describeWithDatabase('Sale lifecycle (e2e)', () => {
  let app: INestApplicationContext;
  let prisma: PrismaService;
  let orders: SalesOrdersService;
  let customers: CustomersService;
  let storeId: string;
  let branchId: string;
  let userId: string;
  let productId: string;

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
    await app.init();
    prisma = app.get(PrismaService);
    orders = app.get(SalesOrdersService);
    customers = app.get(CustomersService);

    const suffix = randomUUID().slice(0, 8);
    storeId = (await prisma.store.create({ data: { name: `Life ${suffix}` } }))
      .id;
    branchId = (
      await prisma.branch.create({
        data: { name: 'Main', code: `LIFE-${suffix}`, storeId },
      })
    ).id;
    userId = (
      await prisma.user.create({
        data: {
          email: `life-${suffix}@storepilot.local`,
          passwordHash: 'not-used',
          role: Role.OWNER,
          storeId,
        },
      })
    ).id;
    productId = (
      await prisma.product.create({
        data: { name: 'Beans', sku: `LIFE-${suffix}`, price: 50, storeId },
      })
    ).id;
    await prisma.inventoryStock.create({
      data: { productId, branchId, quantity: 1_000 },
    });
    await prisma.webhookEndpoint.create({
      data: {
        storeId,
        url: 'https://hooks.example.com/sale',
        secret: 'test',
        events: ['SALE_COMPLETED'],
      },
    });
  });

  afterAll(async () => {
    if (storeId) {
      await prisma.backgroundJob.deleteMany({
        where: { payload: { path: ['payload', 'branchId'], equals: branchId } },
      });
      await prisma.activityEvent.deleteMany({ where: { storeId } });
      await prisma.giftCard.deleteMany({ where: { storeId } });
      await prisma.stockMovement.deleteMany({ where: { branchId } });
      await prisma.customerPointEntry.deleteMany({
        where: { customer: { storeId } },
      });
      await prisma.salesRefund.deleteMany({ where: { branchId } });
      await prisma.salesOrder.deleteMany({ where: { storeId } });
      await prisma.inventoryStock.deleteMany({ where: { branchId } });
      await prisma.user.deleteMany({ where: { id: userId } });
      await prisma.store.delete({ where: { id: storeId } });
    }
    await app?.close();
  });

  /** Two units at 50 each, so a plain sale totals 100. */
  const sell = (extra: Record<string, unknown> = {}) =>
    orders.create(
      {
        orderNumber: `LIFE-${randomUUID()}`,
        storeId,
        branchId,
        items: [{ productId, quantity: 2 }],
        ...extra,
      },
      userId,
    );

  const setStatus = (id: string, status: string, extra = {}) =>
    orders.update(id, { status, ...extra } as never, userId);

  const refundUnits = (sale: Awaited<ReturnType<typeof sell>>, units: number) =>
    orders.refund(
      sale.id,
      {
        refundId: randomUUID(),
        items: [{ salesOrderItemId: sale.items[0].id, quantity: units }],
      },
      userId,
    );

  async function issueCard(balance: number) {
    const code = `GC-${randomUUID().slice(0, 8).toUpperCase()}`;
    const { id } = await prisma.giftCard.create({
      data: { storeId, code, initialBalance: balance, balance },
    });
    return { id, code };
  }

  const cardBalance = async (id: string) =>
    Number(
      (await prisma.giftCard.findUniqueOrThrow({ where: { id } })).balance,
    );

  async function customerWithPoints(points: number) {
    const { id } = await prisma.customer.create({
      data: { name: 'Points', storeId },
    });
    if (points) {
      await prisma.customerPointEntry.create({
        data: { customerId: id, type: 'EARN', points },
      });
    }
    return id;
  }

  const pointBalance = async (id: string) =>
    (await customers.points(id)).balance;

  const stock = async () =>
    (
      await prisma.inventoryStock.findUniqueOrThrow({
        where: { productId_branchId: { productId, branchId } },
      })
    ).quantity;

  const queuedWebhooks = (orderId: string) =>
    prisma.backgroundJob.count({
      where: { payload: { path: ['payload', 'orderId'], equals: orderId } },
    });

  it('charges the gift card and awards points when a draft is completed', async () => {
    const card = await issueCard(130);
    const customerId = await customerWithPoints(0);
    const draft = await sell({
      status: 'DRAFT',
      customerId,
      paymentMethod: PaymentMethod.GIFT_CARD,
      giftCardCode: card.code.toLowerCase(),
    });
    expect(await cardBalance(card.id)).toBe(130);

    await setStatus(draft.id, 'COMPLETED');
    expect(await cardBalance(card.id)).toBe(30);
    expect(await pointBalance(customerId)).toBe(10);
    expect(await queuedWebhooks(draft.id)).toBe(1);
  });

  it('keeps the draft and its stock when the gift card cannot pay', async () => {
    const card = await issueCard(99);
    const gift = { status: 'DRAFT', paymentMethod: PaymentMethod.GIFT_CARD };
    const short = await sell({ ...gift, giftCardCode: card.code });
    const missing = await sell(gift);
    const before = await stock();

    await expect(setStatus(short.id, 'COMPLETED')).rejects.toThrow(
      'Insufficient gift card balance',
    );
    await expect(setStatus(missing.id, 'COMPLETED')).rejects.toThrow(
      'Enter the gift card code',
    );
    expect(await stock()).toBe(before);
    expect((await orders.findOne(short.id)).status).toBe('DRAFT');
    expect(await queuedWebhooks(short.id)).toBe(0);

    const paying = await issueCard(100);
    await setStatus(missing.id, 'COMPLETED', { giftCardCode: paying.code });
    expect(await cardBalance(paying.id)).toBe(0);
  });

  it('charges only the gift card part of a split draft', async () => {
    const card = await issueCard(100);
    const draft = await sell({
      status: 'DRAFT',
      giftCardCode: card.code,
      payments: [
        { method: PaymentMethod.CASH, amount: 70 },
        { method: PaymentMethod.GIFT_CARD, amount: 30 },
      ],
    });
    await setStatus(draft.id, 'COMPLETED');
    expect(await cardBalance(card.id)).toBe(70);
  });

  it('refunds what was paid and settles the points across split refunds', async () => {
    const customerId = await customerWithPoints(50);
    const sale = await sell({ customerId, pointsToRedeem: 50 });
    expect(Number(sale.totalAmount)).toBe(50);
    expect(await pointBalance(customerId)).toBe(5);

    const half = await refundUnits(sale, 1);
    expect(Number(half.refundedAmount)).toBe(25);
    expect(await pointBalance(customerId)).toBe(5 + 25 - 3);

    const full = await refundUnits(sale, 1);
    expect(full.status).toBe('REFUNDED');
    expect(Number(full.refundedAmount)).toBe(50);
    expect(await pointBalance(customerId)).toBe(50);
  });

  it('returns points when a sale or draft is cancelled or deleted', async () => {
    const customerId = await customerWithPoints(50);
    const redeem = { customerId, pointsToRedeem: 50 };

    const sale = await sell(redeem);
    await setStatus(sale.id, 'CANCELLED');
    expect(await pointBalance(customerId)).toBe(50);
    await orders.remove(sale.id, userId);
    expect(await pointBalance(customerId)).toBe(50);

    const cancelled = await sell({ ...redeem, status: 'DRAFT' });
    expect(await pointBalance(customerId)).toBe(0);
    await setStatus(cancelled.id, 'CANCELLED');
    expect(await pointBalance(customerId)).toBe(50);

    const deleted = await sell({ ...redeem, status: 'DRAFT' });
    await orders.remove(deleted.id, userId);
    expect(await pointBalance(customerId)).toBe(50);
  });

  it('credits a gift card only for the part not refunded yet', async () => {
    const card = await issueCard(100);
    const sale = await sell({
      paymentMethod: PaymentMethod.GIFT_CARD,
      giftCardCode: card.code,
    });
    await refundUnits(sale, 1);
    await setStatus(sale.id, 'CANCELLED');
    expect(await cardBalance(card.id)).toBe(50);
  });

  it('records a retried sale once, even when the retries overlap', async () => {
    const card = await issueCard(500);
    const request = {
      idempotencyKey: randomUUID(),
      orderNumber: `LIFE-${randomUUID()}`,
      paymentMethod: PaymentMethod.GIFT_CARD,
      giftCardCode: card.code,
    };
    const before = await stock();
    const sales = await Promise.all(
      Array.from({ length: 5 }, () => sell(request)),
    );
    expect(new Set(sales.map(({ id }) => id)).size).toBe(1);
    expect(await stock()).toBe(before - 2);
    expect(await cardBalance(card.id)).toBe(400);
    expect(await queuedWebhooks(sales[0].id)).toBe(1);

    await expect(
      sell({ ...request, items: [{ productId, quantity: 3 }] }),
    ).rejects.toThrow('already belongs to a different sale');
    // A new key does not get around the unique order number.
    await expect(
      sell({ ...request, idempotencyKey: randomUUID() }),
    ).rejects.toThrow();
  });

  it('retries transactions that PostgreSQL stops because of a deadlock', async () => {
    const [first, second] = await Promise.all([issueCard(0), issueCard(0)]);
    let attempts = 0;
    const addToBoth = (ids: string[]) =>
      prisma.$transaction(async (tx) => {
        attempts += 1;
        for (const id of ids) {
          await tx.giftCard.update({
            where: { id },
            data: { balance: { increment: 1 } },
          });
          await delay(200);
        }
      });
    await Promise.all([
      addToBoth([first.id, second.id]),
      addToBoth([second.id, first.id]),
    ]);
    expect(attempts).toBeGreaterThan(2);
    expect(await cardBalance(first.id)).toBe(2);
    expect(await cardBalance(second.id)).toBe(2);
  });
});
