import { PrismaService } from '../prisma/prisma.service';
import { branchPerformanceRange } from './branch-performance';
import { StatisticsService, TransactionClient } from './statistics.service';

jest.mock('../prisma/prisma.service', () => ({
  PrismaService: class PrismaService {},
}));

describe('StatisticsService', () => {
  type MockPrismaService = {
    businessStatistic: {
      findFirst: jest.Mock;
      groupBy: jest.Mock;
    };
    $queryRaw: jest.Mock;
    inventoryStock: { findMany: jest.Mock };
    stockTransfer: { count: jest.Mock };
    stockCount: { count: jest.Mock };
    cashShift: { count: jest.Mock; findMany: jest.Mock };
    salesOrder: { findMany: jest.Mock };
    expense: { aggregate: jest.Mock };
  };

  const prisma: MockPrismaService = {
    businessStatistic: {
      findFirst: jest.fn(),
      groupBy: jest.fn(),
    },
    $queryRaw: jest.fn(),
    inventoryStock: { findMany: jest.fn() },
    stockTransfer: { count: jest.fn() },
    stockCount: { count: jest.fn() },
    cashShift: { count: jest.fn(), findMany: jest.fn() },
    salesOrder: { findMany: jest.fn() },
    expense: { aggregate: jest.fn() },
  };

  let service: StatisticsService;

  beforeEach(() => {
    jest.clearAllMocks();
    service = new StatisticsService(prisma as unknown as PrismaService);
  });

  it('uses Bangkok midnight as the inclusive start and the day after the selected end', () => {
    expect(branchPerformanceRange('2026-07-01', '2026-07-02')).toEqual({
      start: new Date('2026-06-30T17:00:00.000Z'),
      end: new Date('2026-07-02T17:00:00.000Z'),
    });
    expect(() => branchPerformanceRange('2026-07-02', '2026-07-01')).toThrow(
      'Choose a valid branch performance date range',
    );
  });

  it('ends a 23-hour New York trading day at the next local midnight', () => {
    expect(
      branchPerformanceRange('2026-03-08', '2026-03-08', 'America/New_York'),
    ).toEqual({
      start: new Date('2026-03-08T05:00:00Z'),
      end: new Date('2026-03-09T04:00:00Z'),
    });
  });

  it('totals fractional unit values and clamps the inactivity window', async () => {
    prisma.inventoryStock.findMany.mockResolvedValueOnce(
      ['0.10', '0.20'].map((cost, index) => ({
        productId: String(index),
        quantity: 3,
        product: { cost, price: '0.33', sku: String(index), name: 'Tea' },
      })),
    );
    Object.assign(prisma, {
      salesOrderItem: { findMany: jest.fn().mockResolvedValue([]) },
    });
    await expect(service.inventoryValuation('s-1', 0)).resolves.toMatchObject({
      deadStockDays: 1,
      totalCostValue: 0.9,
      totalRetailValue: 1.98,
      deadStockCostValue: 0.9,
    });
  });

  describe('findAll', () => {
    const mockStatRows = [
      {
        date: new Date('2026-06-28T00:00:00.000Z'),
        _sum: {
          revenue: 100.5,
          orderCount: 2,
          unitsSold: 5,
          productBuyCount: 4,
          productReturnCount: 1,
          customerCount: 2,
        },
      },
      {
        date: new Date('2026-06-29T00:00:00.000Z'),
        _sum: {
          revenue: 250.0,
          orderCount: 3,
          unitsSold: 8,
          productBuyCount: 7,
          productReturnCount: 0,
          customerCount: 3,
        },
      },
    ];

    it('returns 7-day week statistics based on the latest available date', async () => {
      const latestDate = new Date(Date.UTC(2026, 5, 29, 12, 0, 0));
      prisma.businessStatistic.findFirst.mockResolvedValue({
        date: latestDate,
      });
      prisma.businessStatistic.groupBy.mockResolvedValue(mockStatRows);

      const result = await service.findAll({
        period: 'week',
        storeId: 'store-1',
      });

      expect(prisma.businessStatistic.groupBy).toHaveBeenCalledWith(
        expect.objectContaining({
          by: ['date'],
          where: {
            storeId: 'store-1',
            date: {
              gte: new Date(Date.UTC(2026, 5, 23, 0, 0, 0, 0)),
              lte: new Date(Date.UTC(2026, 5, 29, 23, 59, 59, 999)),
            },
          },
        }),
      );

      expect(result.period).toBe('week');
      expect(result.startDate).toBe('2026-06-23');
      expect(result.endDate).toBe('2026-06-29');
      expect(result.totals).toEqual({
        revenue: 350.5,
        orderCount: 5,
        unitsSold: 13,
        productBuyCount: 11,
        productReturnCount: 1,
        customerCount: 5,
      });
      expect(result.series).toHaveLength(2);
      expect(result.mix).toEqual([
        { label: 'Orders', value: 5 },
        { label: 'Product buys', value: 11 },
        { label: 'Returns', value: 1 },
      ]);
    });

    it('returns month statistics for a requested month and year', async () => {
      prisma.businessStatistic.findFirst.mockResolvedValue({
        date: new Date(Date.UTC(2026, 5, 30)),
      });
      prisma.businessStatistic.groupBy.mockResolvedValue([]);

      const result = await service.findAll({
        period: 'month',
        month: 5,
        year: 2026,
      });

      expect(prisma.businessStatistic.groupBy).toHaveBeenCalledWith(
        expect.objectContaining({
          by: ['date'],
          where: {
            date: {
              gte: new Date(Date.UTC(2026, 4, 1, 0, 0, 0, 0)),
              lte: new Date(Date.UTC(2026, 4, 31, 23, 59, 59, 999)),
            },
          },
        }),
      );

      expect(result.period).toBe('month');
      expect(result.month).toBe(5);
      expect(result.year).toBe(2026);
      expect(result.startDate).toBe('2026-05-01');
      expect(result.endDate).toBe('2026-05-31');
    });

    it('returns year statistics for a requested year', async () => {
      prisma.businessStatistic.findFirst.mockResolvedValue(null);
      prisma.businessStatistic.groupBy.mockResolvedValue([]);

      const result = await service.findAll({
        period: 'year',
        year: 2025,
      });

      expect(prisma.businessStatistic.groupBy).toHaveBeenCalledWith(
        expect.objectContaining({
          by: ['date'],
          where: {
            date: {
              gte: new Date(Date.UTC(2025, 0, 1, 0, 0, 0, 0)),
              lte: new Date(Date.UTC(2025, 11, 31, 23, 59, 59, 999)),
            },
          },
        }),
      );

      expect(result.period).toBe('year');
      expect(result.year).toBe(2025);
      expect(result.startDate).toBe('2025-01-01');
      expect(result.endDate).toBe('2025-12-31');
    });

    it('ends with today when database has no existing statistics', async () => {
      jest.useFakeTimers({ now: new Date('2027-03-02T05:00:00Z') });
      prisma.businessStatistic.findFirst.mockResolvedValue(null);
      prisma.businessStatistic.groupBy.mockResolvedValue([]);

      const result = await service
        .findAll({})
        .finally(() => jest.useRealTimers());

      expect(result.period).toBe('week');
      expect(result.startDate).toBe('2027-02-24');
      expect(result.endDate).toBe('2027-03-02');
    });
  });

  describe('syncMetrics', () => {
    it('adds to the day it is in the time zone of the store', async () => {
      const tx = {
        store: {
          findUnique: jest.fn().mockResolvedValue({ timezone: 'Asia/Bangkok' }),
        },
        businessStatistic: {
          upsert: jest.fn().mockResolvedValue({}),
        },
      };

      // 01:30 on 16 July in Bangkok.
      const syncDate = new Date(Date.UTC(2026, 6, 15, 18, 30, 0));

      await service.syncMetrics(tx as unknown as TransactionClient, {
        storeId: 'store-1',
        revenue: 120.75,
        orderCount: 1,
        unitsSold: 3,
        productBuyCount: 3,
        productReturnCount: 0,
        customerCount: 1,
        date: syncDate,
      });

      const expectedDayStart = new Date(Date.UTC(2026, 6, 16, 0, 0, 0, 0));

      expect(tx.businessStatistic.upsert).toHaveBeenCalledWith({
        where: {
          storeId_date: { storeId: 'store-1', date: expectedDayStart },
        },
        update: {
          revenue: { increment: 120.75 },
          orderCount: { increment: 1 },
          unitsSold: { increment: 3 },
          productBuyCount: { increment: 3 },
          productReturnCount: { increment: 0 },
          customerCount: { increment: 1 },
        },
        create: {
          storeId: 'store-1',
          date: expectedDayStart,
          revenue: 120.75,
          orderCount: 1,
          unitsSold: 3,
          productBuyCount: 3,
          productReturnCount: 0,
          customerCount: 1,
        },
      });
    });

    it('keeps a refund that is the first event of its day', async () => {
      const tx = {
        businessStatistic: {
          upsert: jest.fn().mockResolvedValue({}),
        },
      };

      await service.syncMetrics(tx as unknown as TransactionClient, {
        storeId: 'store-1',
        revenue: -50.0,
        orderCount: -1,
        unitsSold: -2,
        productReturnCount: 2,
      });

      expect(tx.businessStatistic.upsert).toHaveBeenCalledWith(
        expect.objectContaining({
          update: expect.objectContaining({
            revenue: { increment: -50.0 },
            orderCount: { increment: -1 },
            unitsSold: { increment: -2 },
            productReturnCount: { increment: 2 },
          }) as unknown,
          create: expect.objectContaining({
            revenue: -50,
            orderCount: -1,
            unitsSold: -2,
            productReturnCount: 2,
          }) as unknown,
        }),
      );
    });
  });

  describe('operationalAlerts', () => {
    it('aggregates low stock, pending transfers, stock counts, and cash shift variances', async () => {
      prisma.$queryRaw
        .mockResolvedValueOnce([
          {
            quantity: 0,
            product: 'Cold Brew',
            sku: 'CB-01',
            branch: 'Central',
          },
          {
            quantity: 14,
            product: 'Croissant',
            sku: 'CR-01',
            branch: 'Riverside',
          },
        ])
        // More products are low than the list shows.
        .mockResolvedValueOnce([{ value: '0', units: 14, lowCount: 9 }]);
      prisma.stockTransfer.count.mockResolvedValue(2);
      prisma.stockCount.count.mockResolvedValue(1);
      // The list shows a few of them, and the total counts all.
      prisma.cashShift.count.mockResolvedValue(5);
      prisma.cashShift.findMany.mockResolvedValue([
        { id: 'sh-1', variance: -15.5, branch: { name: 'Central' } },
      ]);

      const result = await service.operationalAlerts('store-1');

      expect(result.total).toBe(17);
      expect(result.lowStockCount).toBe(9);
      expect(result.pendingTransfers).toBe(2);
      expect(result.pendingStockCounts).toBe(1);
      expect(result.cashVarianceShifts).toBe(5);
      expect(prisma.cashShift.count).toHaveBeenCalledWith({
        where: expect.objectContaining({ reviewedAt: null }) as unknown,
      });
      expect(result.items).toHaveLength(5);
      expect(result.items[0]).toMatchObject({
        severity: 'danger',
        title: 'Cold Brew (CB-01)',
        branch: 'Central',
        quantity: 0,
      });
      expect(result.items[4].type).toBe('CASH_VARIANCE');
    });
  });

  describe('executiveSummary', () => {
    it('keeps zero totals when there are no retained orders', async () => {
      prisma.$queryRaw
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([{ value: '0' }]);
      prisma.expense.aggregate.mockResolvedValueOnce({
        _sum: { amount: null },
      });
      expect(await service.executiveSummary()).toMatchObject({
        netSales: 0,
        totalCogs: 0,
        netProfit: 0,
        paymentMix: { CASH: 0, CARD: 0 },
      });
    });
    it('computes net sales, COGS, gross profit, operating expenses, net profit, and payment mix', async () => {
      prisma.$queryRaw.mockResolvedValueOnce([
        {
          paymentMethod: 'CASH',
          totalAmount: '100.00',
          refundedAmount: '10.00',
          discountAmount: '0',
          taxAmount: '0',
          payments: [
            { method: 'CASH', amount: '60.00' },
            { method: 'QR', amount: '40.00' },
          ],
          refunds: [
            { amount: '10.00', toGiftCard: false, createdAt: new Date() },
          ],
          completedAt: new Date(),
          cancelledAt: null,
          totalCost: '46',
        },
        {
          paymentMethod: 'CARD',
          totalAmount: '53.50',
          refundedAmount: '0.00',
          discountAmount: '0',
          taxAmount: '3.50',
          payments: [],
          refunds: [],
          completedAt: new Date(),
          createdAt: new Date(),
          cancelledAt: null,
          totalCost: '46',
        },
      ]);
      prisma.expense.aggregate.mockResolvedValue({
        _sum: { amount: '25.50' },
      });
      prisma.$queryRaw.mockResolvedValueOnce([{ value: '12' }]);

      const result = await service.executiveSummary('store-1');
      expect(result.netSales).toBe(140);
      expect(result.taxCollected).toBe(3.5);
      expect(result.totalCogs).toBe(46);
      expect(result.grossProfit).toBe(94);
      expect(result.operatingExpenses).toBe(25.5);
      expect(result.stockLosses).toBe(12);
      expect(result.netProfit).toBe(56.5);
      // The refund was paid in cash, so the methods add up to the net sales
      // and their tax.
      expect(result.paymentMix.CASH).toBe(50);
      expect(result.paymentMix.QR).toBe(40);
      expect(result.paymentMix.CARD).toBe(53.5);
    });
  });

  describe('consolidatedPnl', () => {
    it('converts multi-store P&L metrics into a single base currency', async () => {
      (prisma as Record<string, any>).store = {
        findMany: jest.fn().mockResolvedValue([
          { id: 's-1', name: 'US Flagship', currency: 'USD' },
          { id: 's-2', name: 'Bangkok Store', currency: 'THB' },
        ]),
      };
      (prisma as Record<string, any>).currencyRate = {
        findMany: jest
          .fn()
          .mockResolvedValue([
            { baseCurrency: 'USD', quoteCurrency: 'THB', rate: '35.000000' },
          ]),
      };
      prisma.$queryRaw
        .mockResolvedValueOnce([
          {
            paymentMethod: 'CASH',
            totalAmount: '100.00',
            refundedAmount: '0.00',
            discountAmount: '0',
            taxAmount: '0',
            payments: [],
            refunds: [],
            createdAt: new Date(),
            totalCost: '40',
            completedAt: new Date(),
          },
        ])
        .mockResolvedValueOnce([{ value: '5' }])
        .mockResolvedValueOnce([
          {
            paymentMethod: 'QR',
            totalAmount: '3500.00',
            refundedAmount: '0.00',
            discountAmount: '0',
            taxAmount: '0',
            payments: [],
            refunds: [],
            createdAt: new Date(),
            totalCost: '1400',
            completedAt: new Date(),
          },
        ]);
      prisma.expense.aggregate
        .mockResolvedValueOnce({ _sum: { amount: '10.00' } })
        .mockResolvedValueOnce({ _sum: { amount: '350.00' } });
      prisma.$queryRaw.mockResolvedValueOnce([{ value: '175' }]);

      const result = await service.consolidatedPnl('USD');
      expect(result.baseCurrency).toBe('USD');
      expect(result.stores).toHaveLength(2);
      expect(result.totals.netSales).toBe(200);
      expect(result.totals.totalCogs).toBe(80);
      expect(result.totals.operatingExpenses).toBe(20);
      expect(result.totals.stockLosses).toBe(10);
      expect(result.totals.netProfit).toBe(90);
    });
  });

  describe('inventoryValuation and staffPerformance', () => {
    it('computes inventory valuation and flags dead stock SKUs', async () => {
      prisma.inventoryStock.findMany.mockResolvedValue([
        {
          productId: 'p-1',
          quantity: 10,
          product: {
            id: 'p-1',
            name: 'Coffee',
            sku: 'CB-1',
            cost: 4,
            price: 10,
          },
        },
        {
          productId: 'p-2',
          quantity: 5,
          product: {
            id: 'p-2',
            name: 'Old Mug',
            sku: 'MG-1',
            cost: 6,
            price: 15,
          },
        },
      ]);
      (prisma as Record<string, any>).salesOrderItem = {
        findMany: jest
          .fn()
          .mockResolvedValue([{ productId: 'p-1', quantity: 3 }]),
      };

      const val = await service.inventoryValuation('s-1', 30);
      expect(val.totalUnits).toBe(15);
      expect(val.totalCostValue).toBe(70);
      expect(val.totalRetailValue).toBe(175);
      expect(val.deadStockCount).toBe(1);
      expect(val.deadStockCostValue).toBe(30);
    });

    it('rounds a half-cent commission up', async () => {
      prisma.salesOrder.findMany.mockResolvedValueOnce([
        {
          userId: 'u',
          totalAmount: '0.35',
          refundedAmount: '0',
          taxAmount: '0',
          user: { id: 'u', name: 'Alice', email: 'a@local', role: 'STAFF' },
        },
      ]);
      const { leaderboard } = await service.staffPerformance('s', 10);
      expect(leaderboard[0].estimatedCommission).toBe(0.04);
    });

    it('aggregates staff sales leaderboard and estimated commissions', async () => {
      prisma.salesOrder.findMany.mockResolvedValue([
        {
          userId: 'u-1',
          totalAmount: '214.00',
          refundedAmount: '21.40',
          taxAmount: '14.00',
          user: { id: 'u-1', name: 'Alice', email: 'a@local', role: 'STAFF' },
        },
        {
          userId: 'u-2',
          totalAmount: '500.00',
          refundedAmount: '0.00',
          taxAmount: '0',
          user: { id: 'u-2', name: 'Bob', email: 'b@local', role: 'MANAGER' },
        },
      ]);

      const perf = await service.staffPerformance(
        's-1',
        5,
        '2026-07-01',
        '2026-07-31',
      );
      expect(prisma.salesOrder.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            storeId: 's-1',
            createdAt: {
              gte: new Date('2026-07-01T00:00:00.000Z'),
              lt: new Date('2026-08-01T00:00:00.000Z'),
            },
          }) as unknown,
        }),
      );
      expect(perf.commissionRate).toBe(5);
      expect(perf.leaderboard[0].userId).toBe('u-2');
      expect(perf.leaderboard[0].estimatedCommission).toBe(25);
      expect(perf.leaderboard[1].netSales).toBe(180);
      expect(perf.leaderboard[1].refundRatePct).toBe(10);
    });
  });
});
