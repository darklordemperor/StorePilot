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
      dailyDigestConfig: {
        findMany: jest.fn().mockResolvedValue([]),
        findUnique: jest.fn().mockResolvedValue(null),
        upsert: jest.fn().mockResolvedValue({
          storeId: 'store-1',
          enabled: true,
          intervalHours: 12,
          lastSentAt: null,
        }),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      dailyDigestLog: {
        create: jest.fn().mockResolvedValue({ id: 'log-1' }),
        findMany: jest
          .fn()
          .mockResolvedValue([{ id: 'log-1', status: 'SENT' }]),
      },
    };
    const scheduled = new NotificationsService(
      statisticsService as never,
      webhooksService as never,
      prisma as never,
    );
    expect(await scheduled.runScheduledDigest()).toEqual({
      dispatchedStores: 1,
    });
    expect(prisma.dailyDigestLog.create).toHaveBeenCalledTimes(1);
    expect(await scheduled.getDigestConfig('store-1')).toEqual(
      expect.objectContaining({ enabled: false, intervalHours: 24 }),
    );
    expect(
      await scheduled.updateDigestConfig({
        storeId: 'store-1',
        enabled: true,
        intervalHours: 12,
      }),
    ).toEqual(expect.objectContaining({ enabled: true, intervalHours: 12 }));
    expect(await scheduled.listDigestLogs('store-1')).toEqual([
      { id: 'log-1', status: 'SENT' },
    ]);
    scheduled.onModuleDestroy();
  });

  it('queues one email to the store owners when SMTP is set up', async () => {
    const digest = {
      generatedAt: '2026-12-23T00:00:00.000Z',
      storeId: 'store-1',
      summary: { netSales: 500, netProfit: 200 },
      alerts: { total: 0 },
    };
    const findUnique = jest.fn().mockResolvedValue({
      name: 'Nimble',
      currency: 'THB',
      timezone: 'Asia/Bangkok',
      users: [{ email: 'owner@example.com' }],
    });
    const jobQueue = { register: jest.fn(), enqueue: jest.fn() };
    const service = new NotificationsService(
      {} as never,
      { dispatch: jest.fn().mockResolvedValue([]) } as never,
      { store: { findUnique } } as never,
      jobQueue as never,
    );
    jest.spyOn(service, 'buildDailyDigest').mockResolvedValue(digest as never);

    expect((await service.sendDailyDigest('store-1')).transport).toBe(
      'log+webhook',
    );
    process.env.SMTP_HOST = 'mail.test';
    try {
      expect((await service.sendDailyDigest('store-1')).transport).toBe('smtp');
      expect(jobQueue.enqueue).toHaveBeenCalledTimes(1);
      expect(jobQueue.enqueue).toHaveBeenCalledWith(
        'email.send',
        expect.objectContaining({ to: ['owner@example.com'] }),
        expect.objectContaining({ maxAttempts: 5 }),
      );
      // Without an owner to send to, the log must not claim an email.
      findUnique.mockResolvedValueOnce({ users: [] });
      expect((await service.sendDailyDigest('store-1')).transport).toBe(
        'log+webhook',
      );
    } finally {
      delete process.env.SMTP_HOST;
    }
  });

  it('schedules each digest run as one shared job per interval', async () => {
    const jobQueue = {
      register: jest.fn(),
      enqueue: jest.fn().mockResolvedValue(true),
    };
    const service = new NotificationsService(
      {} as never,
      {} as never,
      undefined,
      jobQueue as never,
    );
    service.onModuleInit();
    const [type, handler] = jobQueue.register.mock.calls[0] as [
      string,
      () => Promise<void>,
    ];
    await expect(handler()).resolves.toBeUndefined();

    const now = jest.spyOn(Date, 'now').mockReturnValue(7_200_000);
    try {
      await service.enqueueScheduledDigest(3_600_000);
    } finally {
      now.mockRestore();
    }
    expect(jobQueue.enqueue).toHaveBeenCalledWith(
      type,
      {},
      { dedupeKey: `${type}:2`, maxAttempts: 1 },
    );
    service.onModuleDestroy();
  });
});
