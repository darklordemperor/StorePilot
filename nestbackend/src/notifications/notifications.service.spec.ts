jest.mock('../prisma/prisma.service', () => ({
  PrismaService: class PrismaService {},
}));

import { NotificationsService } from './notifications.service';

describe('NotificationsService', () => {
  it('builds and dispatches a daily digest combining executive P&L and operational alerts', async () => {
    const statisticsService = {
      executiveSummary: jest.fn().mockResolvedValue({
        netSales: 500,
        totalCogs: 200,
        grossProfit: 300,
        operatingExpenses: 100,
        netProfit: 200,
        paymentMix: { CASH: 500 },
      }),
      operationalAlerts: jest.fn().mockResolvedValue({
        total: 3,
        lowStockCount: 2,
        pendingTransfers: 1,
        pendingStockCounts: 0,
        cashVarianceShifts: 0,
        items: [],
      }),
    };
    const webhooksService = {
      dispatch: jest
        .fn()
        .mockResolvedValue([{ endpointId: 'wh-1', success: true }]),
    };

    const service = new NotificationsService(
      statisticsService as never,
      webhooksService as never,
    );

    const preview = await service.buildDailyDigest('store-1');
    expect(preview.summary.netProfit).toBe(200);
    expect(preview.alerts.total).toBe(3);

    const sent = await service.sendDailyDigest('store-1');
    expect(sent.sent).toBe(true);
    expect(sent.webhookDeliveries).toBe(1);
    expect(webhooksService.dispatch).toHaveBeenCalledWith(
      'store-1',
      'DAILY_DIGEST',
      expect.objectContaining({ storeId: 'store-1' }),
    );

    const prisma = {
      store: { findMany: jest.fn().mockResolvedValue([{ id: 'store-1' }]) },
    };
    const scheduled = new NotificationsService(
      statisticsService as never,
      webhooksService as never,
      prisma as never,
    );
    expect(await scheduled.runScheduledDigest()).toEqual({
      dispatchedStores: 1,
    });
    scheduled.onModuleDestroy();
  });
});
