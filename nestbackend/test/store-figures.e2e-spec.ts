import { randomUUID } from 'node:crypto';
import type { INestApplicationContext } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AppModule } from '../src/app.module';
import { HistoryRetentionService } from '../src/common/scale/history-retention.service';
import { Role, StockMovementReason } from '../src/generated/prisma/enums';
import { GiftCardsService } from '../src/gift-cards/gift-cards.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { PromoCodesService } from '../src/promo-codes/promo-codes.service';
import { SalesOrdersService } from '../src/sales-orders/sales-orders.service';
import { rebuildStatistics } from '../src/statistics/rebuild-statistics';
import { StatisticsService } from '../src/statistics/statistics.service';
import { StockMovementsService } from '../src/stock-movements/stock-movements.service';

const databaseUrl = process.env.STOREPILOT_TEST_DATABASE_URL;
const describeWithDatabase = databaseUrl ? describe : describe.skip;

jest.setTimeout(30_000);

describeWithDatabase('Store figures (e2e)', () => {
  let app: INestApplicationContext;
  let prisma: PrismaService;
  let orders: SalesOrdersService;
  let statistics: StatisticsService;
  let movements: StockMovementsService;
  let userId: string;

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
    statistics = app.get(StatisticsService);
    movements = app.get(StockMovementsService);
    userId = (
      await prisma.user.create({
        data: {
          email: `figures-${randomUUID()}@storepilot.local`,
          passwordHash: 'not-used',
          role: Role.OWNER,
        },
      })
    ).id;
  });

  afterAll(async () => {
    if (userId) await prisma.user.delete({ where: { id: userId } });
    await app?.close();
  });

  /** A store with one product that costs 30, sells for 50 and has 1,000 in stock. */
  async function openStore(settings: object = {}) {
    const store = await prisma.store.create({
      data: {
        name: `Figures ${randomUUID()}`,
        branches: { create: { name: 'Main' } },
        ...settings,
      },
      include: { branches: true },
    });
    const storeId = store.id;
    const branchId = store.branches[0].id;
    const product = await prisma.product.create({
      data: { name: 'Beans', sku: randomUUID(), price: 50, cost: 30, storeId },
    });
    const productId = product.id;
    await prisma.inventoryStock.create({
      data: { productId, branchId, quantity: 1_000 },
    });
    /** Two units, so a sale without tax totals 100. */
    const sell = (extra: Record<string, unknown> = {}) =>
      orders.create(
        {
          orderNumber: `FIG-${randomUUID()}`,
          storeId,
          branchId,
          items: [{ productId, quantity: 2 }],
          ...extra,
        },
        userId,
      );
    const refundUnits = (sale: Awaited<ReturnType<typeof sell>>, units = 1) =>
      orders.refund(
        sale.id,
        {
          refundId: randomUUID(),
          items: [{ salesOrderItemId: sale.items[0].id, quantity: units }],
        },
        userId,
      );
    return { storeId, branchId, productId, sell, refundUnits };
  }

  const changeOf = async (storeId: string, apply = false) =>
    (await rebuildStatistics(prisma, { apply })).find(
      (change) => change.storeId === storeId,
    );

  const savedDays = (storeId: string) =>
    prisma.businessStatistic.findMany({
      where: { storeId },
      orderBy: { date: 'asc' },
    });

  it('attributes refunds to the local sale day across the spring DST boundary', async () => {
    const { storeId, sell, refundUnits } = await openStore({
      timezone: 'America/New_York',
      currency: 'USD',
    });
    const saleAt = async (at: string) => {
      const sale = await sell();
      await prisma.salesOrder.update({
        where: { id: sale.id },
        data: { completedAt: new Date(at) },
      });
      return sale;
    };
    await saleAt('2025-03-09T04:59:59.999Z');
    await refundUnits(await saleAt('2025-03-09T05:00:00Z'));
    await refundUnits(await saleAt('2025-03-10T03:59:59.999Z'), 2);
    const cancelled = await saleAt('2025-03-09T12:00:00Z');
    await orders.update(cancelled.id, { status: 'CANCELLED' }, userId);
    await saleAt('2025-03-11T04:00:00Z');
    await refundUnits(await saleAt('2025-03-12T12:00:00Z'), 2);
    const fullDay = { storeId, startDate: '2025-03-12', endDate: '2025-03-12' };
    expect((await statistics.salesTrends(fullDay)).current).toMatchObject({
      net: '0.00',
      fullRefunds: 1,
      partialRefunds: 0,
    });
    const day = { storeId, date: '2025-03-09', limit: 1 };
    const first = await statistics.refundDay(day);
    const second = await statistics.refundDay({ ...day, page: 2 });
    expect(first.hasMore).toBe(true);
    expect(second.hasMore).toBe(false);
    expect([...first.items, ...second.items]).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ full: true, amount: '100.00' }),
        expect.objectContaining({ full: false, amount: '50.00' }),
      ]),
    );
    expect(
      (await statistics.refundDay({ ...day, date: '2025-03-10' })).items,
    ).toEqual([]);
    const report = await statistics.salesTrends({
      storeId,
      startDate: '2025-03-09',
      endDate: '2025-03-10',
    });
    expect(report).toMatchObject({
      storeId,
      currency: 'USD',
      timezone: 'America/New_York',
      current: {
        orders: 2,
        gross: '200.00',
        refunds: '150.00',
        net: '50.00',
        netPerOrder: '25.00',
        refundPct: '75.00',
        partialRefunds: 1,
        fullRefunds: 1,
      },
      previous: {
        startDate: '2025-03-07',
        endDate: '2025-03-08',
        orders: 1,
        net: '100.00',
      },
      netChange: '-50.00',
      netChangePct: '-50.00',
      series: [
        { date: '2025-03-09', net: '50.00' },
        { date: '2025-03-10', orders: 0, net: '0.00', netPerOrder: null },
      ],
    });
  });

  it('reconciles discounted retained products, unique buyers and idle branches', async () => {
    const { storeId, branchId, productId, sell, refundUnits } =
      await openStore();
    const idle = await prisma.branch.create({
      data: { storeId, name: 'Idle' },
    });
    const tea = await prisma.product.create({
      data: { storeId, name: 'Tea', sku: randomUUID(), price: 25 },
    });
    await prisma.inventoryStock.create({
      data: { branchId, productId: tea.id, quantity: 50 },
    });
    const buyer = async () =>
      (
        await prisma.customer.create({
          data: { storeId, name: 'Private buyer' },
        })
      ).id;
    const returning = await buyer(),
      first = await buyer(),
      refunded = await buyer();
    const at = async (extra: Record<string, unknown>, day = '10') => {
      const order = await sell(extra);
      await prisma.salesOrder.update({
        where: { id: order.id },
        data: { completedAt: new Date('2025-02-' + day + 'T06:00:00Z') },
      });
      return order;
    };
    await at({ customerId: returning }, '01');
    await at({ customerId: returning });
    await at({ customerId: first });
    await at({ customerId: first });
    await refundUnits(await at({ customerId: refunded }), 2);
    const mixed = await at({
      discountAmount: 15,
      items: [
        { productId, quantity: 2 },
        { productId: tea.id, quantity: 2 },
      ],
    });
    const beans = mixed.items.find((i) => i.productId === productId)!;
    await orders.refund(
      mixed.id,
      {
        refundId: randomUUID(),
        items: [{ salesOrderItemId: beans.id, quantity: 1 }],
      },
      userId,
    );
    const report = await statistics.salesTrends({
      storeId,
      startDate: '2025-02-10',
      endDate: '2025-02-10',
    });
    expect(report.current.net).toBe('390.00');
    expect(report.unallocatedNet).toBe('0.00');
    expect(report.bySales).toMatchObject([
      { id: productId, units: 7, net: '345.00' },
      { id: tea.id, units: 2, net: '45.00' },
    ]);
    expect(report.byUnits).toEqual(report.bySales);
    expect(report.customers).toEqual({
      newBuyers: 1,
      returningBuyers: 1,
      guestOrders: 1,
      guestNet: '90.00',
      identifiedNet: '300.00',
    });
    expect(JSON.stringify(report)).not.toContain('Private buyer');
    expect(report.branches).toMatchObject([
      { id: idle.id, current: '0.00', previous: '0.00' },
      { id: branchId, current: '390.00', orders: 5 },
    ]);
  });

  describe('daily totals', () => {
    it('rebuilds the same totals from the orders as the sales saved', async () => {
      const { storeId, sell, refundUnits } = await openStore();
      await sell();
      const partly = await sell();
      await refundUnits(partly);
      const cancelledAfterRefund = await sell();
      await refundUnits(cancelledAfterRefund);
      await orders.update(
        cancelledAfterRefund.id,
        { status: 'CANCELLED' },
        userId,
      );
      const refunded = await sell();
      await refundUnits(refunded);
      await refundUnits(refunded);
      const draft = await sell({ status: 'DRAFT' });
      await orders.update(draft.id, { status: 'COMPLETED' }, userId);
      await sell({ status: 'DRAFT' });

      expect(await changeOf(storeId)).toMatchObject({
        changedDays: 0,
        revenueBefore: '250.00',
        revenueAfter: '250.00',
      });
      const [day] = await savedDays(storeId);
      expect(day).toMatchObject({
        orderCount: 3,
        unitsSold: 5,
        productBuyCount: 10,
        productReturnCount: 5,
      });
    });

    it('puts each event on its day in the store and keeps days below zero', async () => {
      const { storeId, sell, refundUnits } = await openStore({
        timezone: 'Asia/Bangkok',
      });
      const sale = await sell();
      await refundUnits(sale);
      // 01:30 on 6 January in Bangkok; the refund is from today.
      await prisma.salesOrder.update({
        where: { id: sale.id },
        data: { completedAt: new Date('2026-01-05T18:30:00Z') },
      });
      expect(await changeOf(storeId)).toMatchObject({ changedDays: 2 });
      expect(await savedDays(storeId)).toHaveLength(1);

      await changeOf(storeId, true);
      const days = await savedDays(storeId);
      expect(
        days.map(({ date, revenue, orderCount }) => [
          date.toISOString().slice(0, 10) === '2026-01-06',
          Number(revenue),
          orderCount,
        ]),
      ).toEqual([
        [true, 100, 1],
        [false, -50, 0],
      ]);
      expect(await changeOf(storeId)).toMatchObject({ changedDays: 0 });
    });

    it('loses no sale that is made while the totals are replaced', async () => {
      const { storeId, sell } = await openStore();
      await Promise.all([
        ...Array.from({ length: 6 }, () => sell()),
        rebuildStatistics(prisma, { apply: true }),
        ...Array.from({ length: 6 }, () => sell()),
      ]);
      const [day] = await savedDays(storeId);
      expect(Number(day.revenue)).toBe(1_200);
      expect(day.orderCount).toBe(12);
    });

    it('gives a refund-only day its loss when it is saved', async () => {
      const { storeId } = await openStore({ timezone: 'America/New_York' });
      await prisma.$transaction((tx) =>
        statistics.syncMetrics(tx, {
          storeId,
          revenue: -40,
          unitsSold: -1,
          productReturnCount: 1,
          date: new Date('2026-03-02T03:00:00Z'),
        }),
      );
      const [day] = await savedDays(storeId);
      expect(day.date).toEqual(new Date('2026-03-01T00:00:00Z'));
      expect(Number(day.revenue)).toBe(-40);
    });
  });

  it('takes refunds out of the payment methods, so they add up to the net sales and tax', async () => {
    const { storeId, sell, refundUnits } = await openStore();
    const split = await sell({
      payments: [
        { method: 'CASH', amount: 30 },
        { method: 'QR', amount: 70 },
      ],
    });
    await refundUnits(split);
    await sell({ paymentMethod: 'CARD' });
    const { netSales, paymentMix } = await statistics.executiveSummary(storeId);
    expect(netSales).toBe(150);
    // Cash goes back first, and the rest comes from the QR payment.
    expect(paymentMix).toMatchObject({ CASH: 0, QR: 50, CARD: 100 });
  });

  describe('profit', () => {
    const today = () =>
      new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Bangkok' }).format();

    it('keeps late completions and refunds when the draft predates the report', async () => {
      const { storeId, sell, refundUnits } = await openStore({
        timezone: 'Asia/Bangkok',
      });
      const draft = await sell({ status: 'DRAFT' });
      await prisma.salesOrder.update({
        where: { id: draft.id },
        data: { createdAt: new Date('2020-01-01T12:00:00Z') },
      });
      await orders.update(draft.id, { status: 'COMPLETED' }, userId);
      await refundUnits(draft);
      const { branches } = await statistics.branchPerformance({
        storeId,
        startDate: today(),
        endDate: today(),
      });
      expect(branches).toMatchObject([
        {
          completedOrders: 1,
          grossSales: '100.00',
          refunds: '50.00',
          netSales: '50.00',
          cogs: '30.00',
        },
      ]);
    });

    it('leaves out the tax and takes off what lost stock had cost', async () => {
      const { storeId, branchId, productId, sell, refundUnits } =
        await openStore({ taxRate: 7, timezone: 'Asia/Bangkok' });
      await sell();
      const partly = await sell();
      await refundUnits(partly);
      const cancelled = await sell();
      await refundUnits(cancelled);
      await orders.update(cancelled.id, { status: 'CANCELLED' }, userId);
      const supplier = await prisma.supplier.create({
        data: { name: 'Roaster', storeId },
      });
      for (const extra of [
        { reason: StockMovementReason.LOST },
        { reason: StockMovementReason.EXPIRED },
        {
          reason: StockMovementReason.SUPPLIER_RETURN,
          supplierId: supplier.id,
        },
        {},
      ]) {
        await movements.create(
          { type: 'OUT', quantity: 1, productId, branchId, ...extra },
          userId,
        );
      }
      await prisma.expense.create({
        data: {
          storeId,
          branchId,
          category: 'RENT',
          amount: 10,
          description: 'Rent',
        },
      });

      // Three units kept: 150 of sales that cost 90, and 10.50 of tax.
      const summary = await statistics.executiveSummary(storeId);
      expect(summary).toMatchObject({
        netSales: 150,
        taxCollected: 10.5,
        totalCogs: 90,
        grossProfit: 60,
        stockLosses: 60,
        operatingExpenses: 10,
        netProfit: -10,
      });
      expect(summary.paymentMix.CASH).toBe(160.5);

      const { branches } = await statistics.branchPerformance({
        storeId,
        startDate: today(),
        endDate: today(),
      });
      expect(branches).toEqual([
        expect.objectContaining({
          grossSales: '300.00',
          refunds: '100.00',
          cancellations: '50.00',
          netSales: '150.00',
          taxCollected: '10.50',
          cogs: '90.00',
          grossProfit: '60.00',
          grossMarginPct: '40.0',
          stockLosses: '60.00',
          operatingExpenses: '10.00',
          netProfit: '-10.00',
        }),
      ]);

      const staff = await statistics.staffPerformance(storeId, 10);
      expect(staff.leaderboard[0]).toMatchObject({
        netSales: 150,
        estimatedCommission: 15,
      });
    });

    it('reports the tax of each month where the store is', async () => {
      const { storeId, sell, refundUnits } = await openStore({
        taxRate: 7,
        timezone: 'Asia/Bangkok',
      });
      const at = (id: string, completedAt: string) =>
        prisma.salesOrder.update({
          where: { id },
          data: { completedAt: new Date(completedAt) },
        });
      const january = await sell();
      // 00:30 on 1 February in Bangkok.
      const february = await sell();
      const untaxed = await sell({ taxRate: 0 });
      const lastYear = await sell();
      await refundUnits(january);
      await prisma.salesRefund.updateMany({
        where: { salesOrderId: january.id },
        data: { createdAt: new Date('2025-02-10T05:00:00Z') },
      });
      await at(january.id, '2025-01-31T16:30:00Z');
      await at(february.id, '2025-01-31T17:30:00Z');
      await at(untaxed.id, '2025-02-15T05:00:00Z');
      await at(lastYear.id, '2024-12-31T16:59:00Z');

      expect(await statistics.taxReport({ year: 2025, storeId })).toEqual({
        year: 2025,
        months: [
          {
            month: '2025-01',
            sales: 1,
            salesAmount: '100.00',
            salesTax: '7.00',
            returnsAmount: '0.00',
            returnsTax: '0.00',
            netAmount: '100.00',
            untaxedAmount: '0.00',
            netTax: '7.00',
          },
          {
            month: '2025-02',
            sales: 2,
            salesAmount: '200.00',
            salesTax: '7.00',
            returnsAmount: '50.00',
            returnsTax: '3.50',
            netAmount: '150.00',
            untaxedAmount: '100.00',
            netTax: '3.50',
          },
        ],
      });
    });
  });

  it('counts low stock by the reorder rule of the branch', async () => {
    const { storeId, branchId, productId } = await openStore();
    expect((await statistics.operationalAlerts(storeId)).lowStockCount).toBe(0);
    await prisma.inventoryReorderRule.create({
      data: { branchId, productId, minimum: 1_500, target: 2_000 },
    });
    for (let index = 0; index < 7; index += 1) {
      await prisma.product.create({
        data: {
          name: `Low ${index}`,
          sku: randomUUID(),
          price: 1,
          storeId,
          inventoryStock: { create: { branchId, quantity: 0 } },
        },
      });
    }
    const alerts = await statistics.operationalAlerts(storeId);
    expect(alerts.lowStockCount).toBe(8);
    expect(alerts.total).toBe(8);
    expect(alerts.items).toHaveLength(5);
    expect(alerts.items[0]).toMatchObject({
      type: 'LOW_STOCK',
      branch: 'Main',
      quantity: 1_000,
    });
  });

  describe('store tax', () => {
    it('applies the settings of the store unless the sale has its own', async () => {
      const { sell } = await openStore({ taxRate: 7, taxInclusive: true });
      const inclusive = await sell();
      expect(Number(inclusive.totalAmount)).toBe(100);
      expect(Number(inclusive.taxAmount)).toBe(6.54);
      expect(inclusive.taxInclusive).toBe(true);

      const added = await sell({ taxInclusive: false });
      expect(Number(added.totalAmount)).toBe(107);
      const untaxed = await sell({ taxRate: 0 });
      expect(Number(untaxed.totalAmount)).toBe(100);
      expect(Number(untaxed.taxAmount)).toBe(0);
    });

    it('keeps the terms of a draft when the store changes them', async () => {
      const { storeId, productId, sell } = await openStore({
        taxRate: 7,
        taxInclusive: true,
      });
      const draft = await sell({ status: 'DRAFT' });
      await prisma.store.update({
        where: { id: storeId },
        data: { taxRate: 10, taxInclusive: false },
      });
      const { items, updatedAt } = await orders.findOne(draft.id);
      const edited = await orders.updateDraftItems(
        draft.id,
        {
          updatedAt: updatedAt.toISOString(),
          items: [{ id: items[0].id, productId, quantity: 4 }],
        },
        userId,
        Role.OWNER,
      );
      expect(Number(edited.totalAmount)).toBe(200);
      expect(Number(edited.taxAmount)).toBe(13.08);
    });
  });

  describe('stock losses', () => {
    const today = () =>
      new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Bangkok' }).format();

    it('reports what written-off and returned stock had cost', async () => {
      const { storeId, branchId, productId } = await openStore();
      const supplier = await prisma.supplier.create({
        data: { name: 'Roaster', storeId },
      });
      const remove = (quantity: number, extra: object = {}) =>
        movements.create(
          { type: 'OUT', quantity, productId, branchId, ...extra },
          userId,
        );
      await remove(3, { reason: StockMovementReason.DAMAGED });
      await prisma.product.update({
        where: { id: productId },
        data: { cost: 40 },
      });
      await remove(1, { reason: StockMovementReason.DAMAGED });
      const sentBack = await remove(2, {
        reason: StockMovementReason.SUPPLIER_RETURN,
        supplierId: supplier.id,
      });
      expect(sentBack.supplierId).toBe(supplier.id);
      await remove(5);

      const range = { storeId, startDate: today(), endDate: today() };
      const report = await movements.findLosses(range);
      expect(report.reasons).toEqual([
        { reason: 'DAMAGED', units: 4, value: '130.00' },
        { reason: 'SUPPLIER_RETURN', units: 2, value: '80.00' },
      ]);
      expect(report.products[0]).toMatchObject({ product: 'Beans', units: 4 });
      expect(
        await movements.findLosses({ ...range, branchId: randomUUID() }),
      ).toMatchObject({ reasons: [], productCount: 0 });
      expect(
        await prisma.inventoryStock.findUniqueOrThrow({
          where: { productId_branchId: { productId, branchId } },
        }),
      ).toMatchObject({ quantity: 989 });
    });

    it('refuses reasons and suppliers that do not fit', async () => {
      const { branchId, productId } = await openStore();
      const other = await openStore();
      const foreign = await prisma.supplier.create({
        data: { name: 'Foreign', storeId: other.storeId },
      });
      const record = (extra: object) =>
        movements.create(
          { type: 'OUT', quantity: 1, productId, branchId, ...extra },
          userId,
        );
      await expect(record({ type: 'IN', reason: 'LOST' })).rejects.toThrow(
        'only be given for stock that goes out',
      );
      await expect(record({ reason: 'SUPPLIER_RETURN' })).rejects.toThrow(
        'Choose a supplier',
      );
      await expect(
        record({ reason: 'LOST', supplierId: foreign.id }),
      ).rejects.toThrow('Choose a supplier');
      await expect(
        record({ reason: 'SUPPLIER_RETURN', supplierId: foreign.id }),
      ).rejects.toThrow('active supplier');
      expect(await prisma.stockMovement.count({ where: { branchId } })).toBe(0);
    });
  });

  it('searches gift cards and promo codes', async () => {
    const { storeId } = await openStore();
    const customer = await prisma.customer.create({
      data: { name: 'Malee', storeId },
    });
    const card = { storeId, initialBalance: 5, balance: 5 };
    await prisma.giftCard.createMany({
      data: [
        { ...card, code: 'GC-ONE' },
        { ...card, code: 'GC-TWO', customerId: customer.id },
      ],
    });
    const promo = { storeId, type: 'FIXED' as const, value: 5 };
    await prisma.promoCode.createMany({
      data: [
        { ...promo, code: 'SUMMER' },
        { ...promo, code: 'OTHER', description: 'Winter sale' },
      ],
    });
    const cards = app.get(GiftCardsService);
    const promos = app.get(PromoCodesService);
    const codes = (rows: { code: string }[]) => rows.map(({ code }) => code);
    expect(
      codes(await cards.findAll({ storeId, search: 'one', limit: 5 })),
    ).toEqual(['GC-ONE']);
    expect(codes(await cards.findAll({ storeId, search: 'malee' }))).toEqual([
      'GC-TWO',
    ]);
    expect(codes(await promos.findAll({ storeId, search: 'winter' }))).toEqual([
      'OTHER',
    ]);
    expect(await promos.findAll({ storeId })).toHaveLength(2);
  });

  it('deletes only old deliveries and digest logs', async () => {
    const { storeId } = await openStore();
    const { id: webhookEndpointId } = await prisma.webhookEndpoint.create({
      data: {
        storeId,
        url: 'https://hooks.example.com',
        secret: 'test',
        events: [],
      },
    });
    const old = new Date(Date.now() - 100 * 86_400_000);
    for (const createdAt of [old, new Date()]) {
      await prisma.webhookDelivery.create({
        data: { webhookEndpointId, event: 'TEST', payload: {}, createdAt },
      });
      await prisma.dailyDigestLog.create({
        data: { storeId, transport: 'test', createdAt },
      });
    }
    await app.get(HistoryRetentionService).prune();
    const deliveries = await prisma.webhookDelivery.findMany({
      where: { webhookEndpointId },
    });
    const logs = await prisma.dailyDigestLog.findMany({ where: { storeId } });
    expect(deliveries).toHaveLength(1);
    expect(logs).toHaveLength(1);
    expect(deliveries[0].createdAt > old && logs[0].createdAt > old).toBe(true);
  });
});
