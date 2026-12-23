import type { PrismaService } from '../../prisma/prisma.service';
import {
  HistoryRetentionService,
  historyRetentionDays,
} from './history-retention.service';
import type { JobQueueService } from './job-queue.service';

jest.mock('../../prisma/prisma.service', () => ({
  PrismaService: class PrismaService {},
}));

describe('HistoryRetentionService', () => {
  const prisma = {
    webhookDelivery: { deleteMany: jest.fn().mockResolvedValue({ count: 3 }) },
    dailyDigestLog: { deleteMany: jest.fn().mockResolvedValue({ count: 1 }) },
  };
  const jobQueue = { register: jest.fn(), enqueue: jest.fn() };
  const service = new HistoryRetentionService(
    prisma as unknown as PrismaService,
    jobQueue as unknown as JobQueueService,
  );
  const previous = process.env.HISTORY_RETENTION_DAYS;

  beforeEach(() => jest.clearAllMocks());
  afterEach(() => {
    if (previous === undefined) delete process.env.HISTORY_RETENTION_DAYS;
    else process.env.HISTORY_RETENTION_DAYS = previous;
  });

  it('keeps 90 days unless a whole number of days is set', () => {
    expect(historyRetentionDays(undefined)).toBe(90);
    expect(historyRetentionDays('')).toBe(90);
    expect(historyRetentionDays('soon')).toBe(90);
    expect(historyRetentionDays('-5')).toBe(90);
    expect(historyRetentionDays('30')).toBe(30);
    expect(historyRetentionDays('0')).toBe(0);
  });

  it('deletes only what is older than the limit', async () => {
    process.env.HISTORY_RETENTION_DAYS = '30';
    await expect(
      service.prune(Date.parse('2026-12-31T00:00:00Z')),
    ).resolves.toEqual({ webhookDeliveries: 3, digestLogs: 1 });
    const where = { createdAt: { lt: new Date('2026-12-01T00:00:00Z') } };
    expect(prisma.webhookDelivery.deleteMany).toHaveBeenCalledWith({ where });
    expect(prisma.dailyDigestLog.deleteMany).toHaveBeenCalledWith({ where });
  });

  it('deletes nothing when the limit is off', async () => {
    process.env.HISTORY_RETENTION_DAYS = '0';
    await service.prune();
    expect(prisma.webhookDelivery.deleteMany).not.toHaveBeenCalled();
    expect(prisma.dailyDigestLog.deleteMany).not.toHaveBeenCalled();
  });

  it('asks for one cleanup a day', async () => {
    jobQueue.enqueue.mockRejectedValueOnce(new Error('offline'));
    await expect(service.schedule()).resolves.toBeUndefined();
    await service.schedule();
    expect(jobQueue.enqueue).toHaveBeenLastCalledWith(
      'history.prune',
      {},
      { dedupeKey: `history.prune:${new Date().toISOString().slice(0, 10)}` },
    );
  });
});
