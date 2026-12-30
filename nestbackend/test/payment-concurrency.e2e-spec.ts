import { HttpException } from '@nestjs/common';
import { CashShiftsService } from '../src/cash-shifts/cash-shifts.service';
import { InventoryDomainService } from '../src/inventory/inventory-domain.service';
import { StockTransfersService } from '../src/stock-transfers/stock-transfers.service';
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
      const scope = { branch: { storeId } };
      await prisma.stockMovement.deleteMany({ where: scope });
      await prisma.stockTransfer.deleteMany({
        where: { sourceBranch: { storeId } },
      });
      await prisma.cashShift.deleteMany({ where: scope });
      await prisma.customerPointEntry.deleteMany({
        where: { customer: { storeId } },
      });
      await prisma.salesRefund.deleteMany({ where: scope });
      await prisma.salesOrder.deleteMany({ where: { storeId } });
      await prisma.inventoryStock.deleteMany({ where: scope });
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

  it('rolls back a failed attempt before retrying a PostgreSQL serialization failure', async () => {
    const customerId = await customerWithPoints(100);
    let attempts = 0;
    await prisma.$transaction(async (tx) => {
      attempts++;
      await tx.customerPointEntry.create({
        data: { customerId, type: 'ADJUSTMENT', points: -10 },
      });
      // Inject the SQLSTATE in PostgreSQL to exercise the actual adapter wrapper.
      if (attempts === 1)
        await tx.$executeRaw`DO $$ BEGIN
        RAISE EXCEPTION 'test serialization failure' USING ERRCODE = '40001';
      END $$`;
    });
    expect(attempts).toBe(2);
    expect((await customers.points(customerId)).balance).toBe(90);
    expect(
      await prisma.customerPointEntry.count({
        where: { customerId, type: 'ADJUSTMENT' },
      }),
    ).toBe(1);
  });

  // A business rejection is expected. A pool timeout, an unrelated exception
  // or a lost write must never be counted as successful contention handling.
  async function race<T>(
    attempts: number,
    expected: number,
    rejection: RegExp,
    action: (index: number) => Promise<T>,
  ) {
    const results = await Promise.allSettled(
      Array.from({ length: attempts }, (_, i) => action(i)),
    );
    const winners: T[] = [];
    for (const result of results) {
      if (result.status === 'fulfilled') winners.push(result.value);
      else {
        const error: unknown = result.reason;
        if (!(error instanceof HttpException)) throw error;
        expect([400, 409]).toContain(error.getStatus());
        expect(error.message).toMatch(rejection);
      }
    }
    expect(winners).toHaveLength(expected);
    return winners;
  }

  it('reconciles one shift across seven contention waves (ARCH-03)', async () => {
    const makeBranch = (name: string) =>
      prisma.branch.create({
        data: { storeId, name, code: randomUUID().slice(0, 12) },
      });
    const source = await makeBranch('Dispatch');
    const destination = await makeBranch('Arrival');
    const actor = {
      userId,
      role: Role.OWNER,
      storeId,
      email: 'owner@storepilot.local',
    };
    const inventory = app.get(InventoryDomainService);
    const shifts = app.get(CashShiftsService);
    const transfers = app.get(StockTransfersService);
    const receive = (quantity: number) =>
      prisma.$transaction((tx) =>
        inventory.recordMovement(tx, {
          type: 'IN',
          branchId: source.id,
          productId,
          quantity,
          userId,
        }),
      );
    const quantityAt = async (id: string) =>
      (
        await prisma.inventoryStock.findUniqueOrThrow({
          where: { productId_branchId: { productId, branchId: id } },
        })
      ).quantity;
    const checkout = (extra: Record<string, unknown> = {}) =>
      sell({ branchId: source.id, ...extra });
    await receive(10);
    const shift = await shifts.open(
      { branchId: source.id, openingFloat: 0 },
      actor,
    );
    const sales = await race(100, 10, /Insufficient stock/, () => checkout());
    expect(await quantityAt(source.id)).toBe(0);

    const card = await issueCard(1000);
    await race(20, 10, /Insufficient gift card balance/, () =>
      giftCards.redeem({ storeId, code: card.code, amount: 100 }),
    );
    expect(await balanceOf(card.id)).toBe(0);
    const debits = await prisma.giftCardTransaction.findMany({
      where: { giftCardId: card.id },
    });
    expect(debits.map((d) => Number(d.amount))).toEqual(Array(10).fill(-100));

    const [sale] = sales;
    await race(20, 1, /Only completed sales/, () =>
      orders.refund(
        sale.id,
        {
          refundId: randomUUID(),
          items: [{ salesOrderItemId: sale.items[0].id, quantity: 1 }],
        },
        userId,
      ),
    );
    const refunds = await prisma.salesRefund.findMany({
      where: { branchId: source.id },
    });
    expect(refunds.map((r) => [r.salesOrderId, Number(r.amount)])).toEqual([
      [sale.id, 100],
    ]);
    expect(await quantityAt(source.id)).toBe(1);

    await receive(55);
    const customerId = await customerWithPoints(500);
    const redeemed = await race(10, 5, /Insufficient loyalty points/, () =>
      checkout({ customerId, pointsToRedeem: 100 }),
    );
    expect((await customers.points(customerId)).balance).toBe(0);
    const points = await prisma.customerPointEntry.findMany({
      where: { customerId, type: 'REDEEM' },
    });
    expect(points.map((p) => p.points)).toEqual(Array(5).fill(-100));
    expect(points.map((p) => p.salesOrderId).sort()).toEqual(
      redeemed.map((o) => o.id).sort(),
    );

    const promo = await prisma.promoCode.create({
      data: {
        storeId,
        code: randomUUID().slice(0, 8).toUpperCase(),
        type: PromoDiscountType.FIXED,
        value: 10,
        maxUses: 1,
      },
    });
    await race(50, 1, /Promo code usage limit reached/, () =>
      checkout({ promoCode: promo.code }),
    );
    expect(
      (await prisma.promoCode.findUniqueOrThrow({ where: { id: promo.id } }))
        .usedCount,
    ).toBe(1);
    expect(
      await prisma.salesOrder.count({ where: { promoCodeId: promo.id } }),
    ).toBe(1);
    expect(await quantityAt(source.id)).toBe(50);

    const ids = Array.from({ length: 100 }, () => randomUUID());
    await prisma.$transaction(async (tx) => {
      await tx.stockTransfer.createMany({
        data: ids.map((id) => ({
          id,
          status: 'APPROVED' as const,
          sourceBranchId: source.id,
          destinationBranchId: destination.id,
          approvedById: userId,
          approvedAt: new Date(),
        })),
      });
      await tx.stockTransferLine.createMany({
        data: ids.map((stockTransferId) => ({
          stockTransferId,
          productId,
          quantity: 1,
        })),
      });
    });
    const received = await race(100, 50, /Insufficient stock/, (i) =>
      transfers.receive(ids[i], userId),
    );
    expect(await quantityAt(source.id)).toBe(0);
    expect(await quantityAt(destination.id)).toBe(50);
    const pending = await prisma.stockTransfer.findMany({
      where: { sourceBranchId: source.id, status: 'APPROVED' },
    });
    expect(pending).toHaveLength(50);
    const moves = await prisma.stockMovement.findMany({
      where: { branchId: { in: [source.id, destination.id] } },
    });
    const actual = moves.map((m) =>
      [
        m.branchId,
        m.type,
        m.quantity,
        m.stockTransferId ?? m.salesOrderId,
      ].join('/'),
    );
    const expected = [
      [source.id, 'IN', 10, null],
      [source.id, 'IN', 55, null],
      [source.id, 'RETURN', 1, sale.id],
      ...received.flatMap((t) => [
        [source.id, 'OUT', 1, t.id],
        [destination.id, 'IN', 1, t.id],
      ]),
    ];
    const ordersInShift = await prisma.salesOrder.findMany({
      where: { branchId: source.id },
    });
    expect(ordersInShift).toHaveLength(16);
    for (const order of ordersInShift)
      expected.push([source.id, 'SALE', 1, order.id]);
    expect(actual.sort()).toEqual(expected.map((row) => row.join('/')).sort());
    // 10 cash tickets, one full return, five fully discounted tickets, one promo.
    const totals = await prisma.salesOrder.aggregate({
      where: { branchId: source.id },
      _sum: { totalAmount: true, refundedAmount: true },
    });
    expect(Number(totals._sum.totalAmount)).toBe(1090);
    expect(Number(totals._sum.refundedAmount)).toBe(100);
    const [closed] = await race(10, 1, /already closed/, () =>
      shifts.close(shift.id, { countedCash: 990 }, actor),
    );
    expect(Number(closed.expectedCash)).toBe(990);
    expect(Number(closed.variance)).toBe(0);
    expect(
      await prisma.activityEvent.count({
        where: { action: 'CASH_SHIFT_CLOSED', subjectId: shift.id },
      }),
    ).toBe(1);
  }, 120_000);

  // Deadlocks are retried, so a bad lock order would only show up as slowness.
  it('took its locks in an order that never deadlocks', async () => {
    expect(await countDeadlocks()).toBe(deadlocksBefore);
  });
});
