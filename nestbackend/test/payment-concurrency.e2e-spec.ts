import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import type { INestApplicationContext } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AppModule } from '../src/app.module';
import { CustomersService } from '../src/customers/customers.service';
import {
  PaymentMethod,
  PromoDiscountType,
  Role,
} from '../src/generated/prisma/enums';
import { GiftCardsService } from '../src/gift-cards/gift-cards.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { SalesOrdersService } from '../src/sales-orders/sales-orders.service';

const databaseUrl = process.env.STOREPILOT_TEST_DATABASE_URL;
const describeWithDatabase = databaseUrl ? describe : describe.skip;
const PARALLEL = 8;

jest.setTimeout(30_000);

describeWithDatabase('Payment concurrency (e2e)', () => {
  let app: INestApplicationContext;
  let prisma: PrismaService;
  let orders: SalesOrdersService;
  let giftCards: GiftCardsService;
  let customers: CustomersService;
  let storeId: string;
  let branchId: string;
  let userId: string;
  let productId: string;
  let deadlocksBefore: number;

  async function countDeadlocks() {
    // PostgreSQL publishes this counter up to a second late.
    await delay(1_200);
    const [row] = await prisma.$queryRaw<{ deadlocks: number }[]>`
      SELECT "deadlocks"::int FROM pg_stat_database
      WHERE "datname" = current_database()
    `;
    return row.deadlocks;
  }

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
    giftCards = app.get(GiftCardsService);
    customers = app.get(CustomersService);

    const suffix = randomUUID().slice(0, 8);
    storeId = (await prisma.store.create({ data: { name: `Pay ${suffix}` } }))
      .id;
    branchId = (
      await prisma.branch.create({
        data: { name: 'Main', code: `PAY-${suffix}`, storeId },
      })
    ).id;
    userId = (
      await prisma.user.create({
        data: {
          email: `pay-${suffix}@storepilot.local`,
          passwordHash: 'not-used',
          role: Role.OWNER,
          storeId,
        },
      })
    ).id;
    productId = (
      await prisma.product.create({
        data: { name: 'Beans', sku: `PAY-${suffix}`, price: 100, storeId },
      })
    ).id;
    await prisma.inventoryStock.create({
      data: { productId, branchId, quantity: 10_000 },
    });
    deadlocksBefore = await countDeadlocks();
  });

  afterAll(async () => {
    if (storeId) {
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

  const sell = (extra: Record<string, unknown> = {}) =>
    orders.create(
      {
        orderNumber: `PAY-${randomUUID()}`,
        storeId,
        branchId,
        items: [{ productId, quantity: 1 }],
        ...extra,
      },
      userId,
    );

  async function runTogether(action: (index: number) => Promise<unknown>) {
    const results = await Promise.allSettled(
      Array.from({ length: PARALLEL }, (_, index) => action(index)),
    );
    const failures = results.flatMap((result) =>
      result.status === 'rejected' ? [String(result.reason)] : [],
    );
    return { succeeded: results.length - failures.length, failures };
  }

  async function issueCard(balance: number) {
    const code = `GC-${randomUUID().slice(0, 8).toUpperCase()}`;
    const card = await prisma.giftCard.create({
      data: { storeId, code, initialBalance: balance, balance },
    });
    return { id: card.id, code };
  }

  const balanceOf = async (id: string) =>
    Number(
      (await prisma.giftCard.findUniqueOrThrow({ where: { id } })).balance,
    );

  async function customerWithPoints(points: number) {
    const customer = await prisma.customer.create({
      data: { name: 'Points', storeId },
    });
    await prisma.customerPointEntry.create({
      data: { customerId: customer.id, type: 'EARN', points },
    });
    return customer.id;
  }

  it('spends a gift card balance once when several sales use it together', async () => {
    const card = await issueCard(100);
    const { succeeded, failures } = await runTogether(() =>
      sell({
        paymentMethod: PaymentMethod.GIFT_CARD,
        giftCardCode: card.code,
      }),
    );
    expect(succeeded).toBe(1);
    expect(failures).toHaveLength(PARALLEL - 1);
    for (const failure of failures) {
      expect(failure).toContain('Insufficient gift card balance');
    }
    expect(await balanceOf(card.id)).toBe(0);
  });

  it('spends a gift card balance once when sales and direct redemptions overlap', async () => {
    // Repeated because the overlap window is short.
    for (let round = 0; round < 5; round += 1) {
      const card = await issueCard(100);
      const { succeeded } = await runTogether((index) =>
        index % 2 === 0
          ? sell({
              paymentMethod: PaymentMethod.GIFT_CARD,
              giftCardCode: card.code,
            })
          : giftCards.redeem({ storeId, code: card.code, amount: 100 }),
      );
      expect(succeeded).toBe(1);
      expect(await balanceOf(card.id)).toBe(0);
    }
  });

  it('spends a gift card balance once under simultaneous direct redemptions', async () => {
    const card = await issueCard(100);
    const { succeeded } = await runTogether(() =>
      giftCards.redeem({ storeId, code: card.code, amount: 60 }),
    );
    expect(succeeded).toBe(1);
    expect(await balanceOf(card.id)).toBe(40);
  });

  it('keeps every simultaneous top-up, adjustment, and store-credit refund', async () => {
    const card = await issueCard(100);
    const sales = await Promise.all(
      Array.from({ length: PARALLEL }, () => sell()),
    );
    const { succeeded, failures } = await runTogether((index) => {
      if (index % 3 === 0) return giftCards.topUp(card.id, { amount: 10 });
      if (index % 3 === 1) return giftCards.adjust(card.id, { amount: -5 });
      const [item] = sales[index].items;
      return orders.refund(
        sales[index].id,
        {
          refundId: randomUUID(),
          items: [{ salesOrderItemId: item.id, quantity: 1 }],
          refundToGiftCard: true,
          giftCardCode: card.code,
        },
        userId,
      );
    });
    expect(failures).toEqual([]);
    expect(succeeded).toBe(PARALLEL);
    // Top-ups 3 x 10, adjustments 3 x -5, refunds 2 x 100.
    expect(await balanceOf(card.id)).toBe(100 + 30 - 15 + 200);
  });

  it('never applies a promo code more often than its limit', async () => {
    const code = `PROMO-${randomUUID().slice(0, 6).toUpperCase()}`;
    const promo = await prisma.promoCode.create({
      data: {
        storeId,
        code,
        type: PromoDiscountType.FIXED,
        value: 10,
        maxUses: 2,
      },
    });
    const { succeeded, failures } = await runTogether(() =>
      sell({ promoCode: code }),
    );
    expect(succeeded).toBe(2);
    for (const failure of failures) {
      expect(failure).toContain('Promo code usage limit reached');
    }
    const after = await prisma.promoCode.findUniqueOrThrow({
      where: { id: promo.id },
    });
    expect(after.usedCount).toBe(2);
  });

  it('redeems loyalty points once when several sales use them together', async () => {
    const customerId = await customerWithPoints(50);
    const { succeeded } = await runTogether(() =>
      sell({ customerId, pointsToRedeem: 50 }),
    );
    // One sale spends all 50 points and earns 5, too few for another.
    expect(succeeded).toBe(1);
    expect((await customers.points(customerId)).balance).toBe(5);
  });

  it('never reduces loyalty points below zero under simultaneous adjustments', async () => {
    const customerId = await customerWithPoints(50);
    const { succeeded } = await runTogether(() =>
      customers.adjustPoints(customerId, { points: -30 }, userId),
    );
    expect(succeeded).toBe(1);
    expect((await customers.points(customerId)).balance).toBe(20);
  });

  // Deadlocks are retried, so a bad lock order would only show up as slowness.
  it('took its locks in an order that never deadlocks', async () => {
    expect(await countDeadlocks()).toBe(deadlocksBefore);
  });
});
