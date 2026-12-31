import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import type { INestApplicationContext } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AppModule } from '../src/app.module';
import { CashShiftsService } from '../src/cash-shifts/cash-shifts.service';
import { CustomersService } from '../src/customers/customers.service';
import { PaymentMethod, Role } from '../src/generated/prisma/enums';
import { PrismaService } from '../src/prisma/prisma.service';
import { StoresService } from '../src/stores/stores.service';
import { ProductsService } from '../src/products/products.service';
import { SalesOrderItemsService } from '../src/sales-order-items/sales-order-items.service';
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
      await prisma.cashShift.deleteMany({ where: { branchId } });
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

  const cashier = () => ({
    userId,
    email: 'life@storepilot.local',
    role: Role.OWNER,
    storeId,
  });
  const openShift = () =>
    app.get(CashShiftsService).open({ branchId, openingFloat: 0 }, cashier());
  const closeShift = async (id: string) =>
    Number(
      (
        await app
          .get(CashShiftsService)
          .close(id, { countedCash: 0 }, cashier())
      ).expectedCash,
    );

  it('counts money in the shift that handled it, and keeps old reports the same', async () => {
    const first = await openShift();
    const [sale, cancelled, credited] = [
      await sell(),
      await sell(),
      await sell(),
    ];
    const draft = await sell({ status: 'DRAFT' });
    expect(await closeShift(first.id)).toBe(300);
    const report = async () => ({
      ...(await app.get(CashShiftsService).zReport(first.id, cashier())),
      shift: undefined,
    });
    const before = await report();

    const second = await openShift();
    await refundUnits(sale, 1);
    await setStatus(cancelled.id, 'CANCELLED');
    await setStatus(draft.id, 'COMPLETED');
    await orders.refund(
      credited.id,
      {
        refundId: randomUUID(),
        items: [{ salesOrderItemId: credited.items[0].id, quantity: 1 }],
        refundToGiftCard: true,
      },
      userId,
    );
    // -50 refund, -100 cancelled, +100 approved draft; the store credit is no cash.
    expect(await closeShift(second.id)).toBe(-50);
    expect(await report()).toEqual(before);
  });

  it('loses no sale that is saved while the shift closes', async () => {
    const first = await openShift();
    const sales = Array.from({ length: 12 }, () => sell());
    await delay(15);
    const [early] = await Promise.all([closeShift(first.id), ...sales]);
    const second = await openShift();
    const late = await Promise.all([sell(), closeShift(second.id)]);
    const third = await openShift();
    const rest = await closeShift(third.id);
    const between = await prisma.salesOrder.count({
      where: {
        branchId,
        completedAt: { gt: (await shiftEnd(first.id))!, lt: second.openedAt },
      },
    });
    const between2 = await prisma.salesOrder.count({
      where: {
        branchId,
        completedAt: { gt: (await shiftEnd(second.id))!, lt: third.openedAt },
      },
    });
    // Sales without an open shift belong to none; every other one is counted.
    expect(early + late[1] + rest + (between + between2) * 100).toBe(1_300);
    const opened = await Promise.allSettled([openShift(), openShift()]);
    expect(opened.filter(({ status }) => status === 'fulfilled')).toHaveLength(
      1,
    );
  });

  const shiftEnd = async (id: string) =>
    (await prisma.cashShift.findUniqueOrThrow({ where: { id } })).closedAt;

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

  it('keeps cancelled drafts terminal without charging or posting stock', async () => {
    const before = await stock();
    const card = await issueCard(150);
    const draft = await sell({
      status: 'DRAFT',
      paymentMethod: PaymentMethod.GIFT_CARD,
      giftCardCode: card.code,
    });
    await setStatus(draft.id, 'CANCELLED');
    await expect(setStatus(draft.id, 'COMPLETED')).rejects.toThrow(
      'Invalid status transition',
    );
    expect((await orders.findOne(draft.id)).status).toBe('CANCELLED');
    expect(await stock()).toBe(before);
    expect(await cardBalance(card.id)).toBe(150);
    expect(await queuedWebhooks(draft.id)).toBe(0);
    expect(
      await prisma.stockMovement.count({ where: { salesOrderId: draft.id } }),
    ).toBe(0);
  });

  it('posts one sale and one return across repeated status updates', async () => {
    const before = await stock();
    const draft = await sell({ status: 'DRAFT' });
    const ledger = () =>
      prisma.stockMovement.findMany({
        where: { salesOrderId: draft.id, productId, branchId },
        select: { id: true, type: true, quantity: true },
      });
    expect(await ledger()).toEqual([]);
    await setStatus(draft.id, 'COMPLETED');
    await setStatus(draft.id, 'COMPLETED');
    const posted = await ledger();
    expect(posted).toEqual([
      expect.objectContaining({ type: 'SALE', quantity: 2 }),
    ]);
    expect(await stock()).toBe(before - 2);
    await setStatus(draft.id, 'CANCELLED');
    await setStatus(draft.id, 'CANCELLED');
    const restored = await ledger();
    expect(restored).toHaveLength(2);
    expect(restored).toContainEqual(posted[0]);
    expect(restored).toContainEqual(
      expect.objectContaining({ type: 'RETURN', quantity: 2 }),
    );
    expect(await stock()).toBe(before);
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

  async function createPromo(maxUses?: number) {
    return prisma.promoCode.create({
      data: {
        storeId,
        code: `TEN-${randomUUID().slice(0, 8).toUpperCase()}`,
        type: 'PERCENTAGE',
        value: 10,
        maxUses,
      },
    });
  }

  it('keeps discounts and tax when a draft is edited', async () => {
    const promo = await createPromo();
    const customerId = await customerWithPoints(5);
    // 100 - 20 manual - 10 promo - 5 points = 65, plus 7% tax.
    const draft = await sell({
      status: 'DRAFT',
      customerId,
      discountAmount: 20,
      promoCode: promo.code,
      pointsToRedeem: 5,
      taxRate: 7,
    });
    expect(Number(draft.totalAmount)).toBe(69.55);

    // 200 - 20 - 20 - 5 = 155, plus 7% tax.
    const edited = await orders.updateDraftItems(
      draft.id,
      {
        updatedAt: draft.updatedAt.toISOString(),
        items: [{ id: draft.items[0].id, productId, quantity: 4 }],
      },
      userId,
      Role.OWNER,
    );
    expect(Number(edited.totalAmount)).toBe(165.85);

    // The single-item endpoints price the draft the same way.
    const items = app.get(SalesOrderItemsService);
    const extra = await items.create(
      { salesOrderId: draft.id, productId, quantity: 2 },
      userId,
    );
    const saved = () =>
      prisma.salesOrder.findUniqueOrThrow({ where: { id: draft.id } });
    expect(Number((await saved()).totalAmount)).toBe(262.15);
    await items.remove(extra.id, userId);
    await items.update(draft.items[0].id, { quantity: 2 }, userId);
    const restored = await saved();
    expect(Number(restored.subtotal)).toBe(100);
    expect(Number(restored.discountAmount)).toBe(35);
    expect(Number(restored.taxAmount)).toBe(4.55);
    expect(Number(restored.totalAmount)).toBe(69.55);
  });

  it('never takes more points than the order is worth', async () => {
    const customerId = await customerWithPoints(200);
    // 100 - 20 manual leaves room for 80 points.
    const redeem = { customerId, discountAmount: 20 };
    await expect(sell({ ...redeem, pointsToRedeem: 81 })).rejects.toMatchObject(
      { response: { code: 'POINTS_EXCEED_ORDER' } },
    );
    expect(await pointBalance(customerId)).toBe(200);

    const draft = await sell({
      ...redeem,
      pointsToRedeem: 80,
      status: 'DRAFT',
    });
    expect(Number(draft.totalAmount)).toBe(0);
    expect(await pointBalance(customerId)).toBe(120);

    // One unit less makes the order worth 30 points.
    const items = app.get(SalesOrderItemsService);
    await items.update(draft.items[0].id, { quantity: 1 }, userId);
    const smaller = await prisma.salesOrder.findUniqueOrThrow({
      where: { id: draft.id },
    });
    expect(smaller.pointsRedeemed).toBe(30);
    expect(Number(smaller.totalAmount)).toBe(0);
    expect(await pointBalance(customerId)).toBe(170);

    await setStatus(draft.id, 'CANCELLED');
    expect(await pointBalance(customerId)).toBe(200);
  });

  it('earns and spends points at the rate of the store', async () => {
    const stores = app.get(StoresService);
    const customerId = await customerWithPoints(200);
    const rate = (pointsEarnAmount: number, pointValue: number) =>
      stores.update(storeId, { pointsEarnAmount, pointValue });
    try {
      await rate(25, 0.5);
      // 100 - 40 points x 0.5 = 80, which earns 3 points.
      const draft = await sell({
        customerId,
        pointsToRedeem: 40,
        status: 'DRAFT',
      });
      expect(Number(draft.totalAmount)).toBe(80);
      await setStatus(draft.id, 'COMPLETED');
      expect(await pointBalance(customerId)).toBe(163);

      // A new rate does not change a sale that was made before it.
      const older = await sell({
        customerId,
        pointsToRedeem: 40,
        status: 'DRAFT',
      });
      await rate(0, 2);
      const items = app.get(SalesOrderItemsService);
      await items.update(older.items[0].id, { quantity: 1 }, userId);
      const repriced = await prisma.salesOrder.findUniqueOrThrow({
        where: { id: older.id },
      });
      expect(Number(repriced.totalAmount)).toBe(30);
      await setStatus(older.id, 'COMPLETED');
      // Earning is off now.
      expect(await pointBalance(customerId)).toBe(123);
    } finally {
      await rate(10, 1);
    }
  });

  it('finds products for an order by code or name, with stock at the branch', async () => {
    const products = app.get(ProductsService);
    const tag = randomUUID().slice(0, 8);
    const create = (name: string, extra: object = {}) =>
      prisma.product.create({
        data: { name, sku: `${tag}-${name}`, price: 1, storeId, ...extra },
      });
    const coded = await create('Zebra', { barcode: `885${tag}` });
    await create(`Apple 885${tag}`);
    await create('Archived', { archivedAt: new Date() });
    await create('Inactive', { isActive: false });
    const find = (query: object) =>
      products.findSellable({ storeId, branchId, ...query });

    const scanned = await find({ search: `885${tag.toUpperCase()}`, limit: 1 });
    expect(scanned.items.map(({ id }) => id)).toEqual([coded.id]);
    expect(scanned.hasMore).toBe(true);
    const all = await find({ search: tag });
    expect(all.items.map(({ name }) => name)).toEqual([
      `Apple 885${tag}`,
      'Zebra',
    ]);
    expect(all.hasMore).toBe(false);

    const byId = await find({ ids: [productId, coded.id] });
    expect(byId.items.map(({ name, quantity }) => [name, quantity])).toEqual([
      ['Beans', expect.any(Number)],
      ['Zebra', 0],
    ]);
    const { items } = await products.findSellable({ storeId, ids: [coded.id] });
    expect(items[0].quantity).toBeNull();
  });

  it('keeps split payments equal to the total when a draft is edited', async () => {
    const card = await issueCard(500);
    // The card is the main method: it pays what the 30 in cash leaves over.
    const draft = await sell({
      status: 'DRAFT',
      paymentMethod: PaymentMethod.GIFT_CARD,
      giftCardCode: card.code,
      payments: [
        { method: PaymentMethod.GIFT_CARD, amount: 70 },
        { method: PaymentMethod.CASH, amount: 30 },
      ],
    });
    const amounts = async () => {
      const rows = await prisma.salesOrderPayment.findMany({
        where: { salesOrderId: draft.id },
      });
      return Object.fromEntries(
        rows.map((row) => [row.method, Number(row.amount)]),
      );
    };
    const items = app.get(SalesOrderItemsService);
    const [line] = draft.items;
    await items.update(line.id, { quantity: 4 }, userId);
    expect(await amounts()).toEqual({ GIFT_CARD: 170, CASH: 30 });

    // An edit from an older version left the payments behind.
    await prisma.salesOrderPayment.updateMany({
      where: { salesOrderId: draft.id, method: PaymentMethod.GIFT_CARD },
      data: { amount: 70 },
    });
    await setStatus(draft.id, 'COMPLETED');
    expect(await amounts()).toEqual({ GIFT_CARD: 170, CASH: 30 });
    expect(await cardBalance(card.id)).toBe(330);
  });

  it('gives the promo use back when a draft is cancelled or deleted', async () => {
    const promo = await createPromo(1);
    const order = { status: 'DRAFT', promoCode: promo.code };
    const usedCount = async () =>
      (await prisma.promoCode.findUniqueOrThrow({ where: { id: promo.id } }))
        .usedCount;

    const cancelled = await sell(order);
    await expect(sell(order)).rejects.toThrow('usage limit reached');
    await setStatus(cancelled.id, 'CANCELLED');
    expect(await usedCount()).toBe(0);

    const deleted = await sell(order);
    await orders.remove(deleted.id, userId);
    expect(await usedCount()).toBe(0);
    // Deleting the cancelled draft must not give its use back a second time.
    const completed = await sell({ promoCode: promo.code });
    await orders.remove(cancelled.id, userId);
    expect(await usedCount()).toBe(1);
    await setStatus(completed.id, 'REFUNDED');
    expect(await usedCount()).toBe(1);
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
