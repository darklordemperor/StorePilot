jest.mock('../prisma/prisma.service', () => ({
  PrismaService: class PrismaService {},
}));

import { NotFoundException } from '@nestjs/common';
import { CacheService } from '../common/scale/cache.service';
import { JobQueueService } from '../common/scale/job-queue.service';
import { PrismaService } from '../prisma/prisma.service';
import { HealthController } from './health.controller';

describe('HealthController', () => {
  it('returns public health, owner system status, and manages DLQ and cache', async () => {
    const prisma = {
      $queryRaw: jest.fn().mockResolvedValue([1]),
    } as unknown as PrismaService;
    const cache = new CacheService();
    cache.set('k1', 'v1', 5_000);
    const queueStats = { queued: 1, active: 0, deadLetters: 0 };
    const retrySpy = jest
      .fn()
      .mockResolvedValueOnce(true)
      .mockResolvedValueOnce(false);
    const clearSpy = jest.fn().mockResolvedValue(2);
    const jobQueue = {
      stats: jest.fn().mockResolvedValue(queueStats),
      getDeadLetters: jest.fn().mockResolvedValue([]),
      retryDeadLetter: retrySpy,
      clearDeadLetters: clearSpy,
    } as unknown as JobQueueService;

    const controller = new HealthController(prisma, cache, jobQueue);

    const health = await controller.check();
    expect(health.status).toBe('ok');
    expect(health.database).toBe('ok');
    expect(health.queue).toEqual(queueStats);

    const system = await controller.systemStatus();
    expect(system.deadLetters).toEqual([]);
    expect(typeof system.redisConfigured).toBe('boolean');

    expect(await controller.retryDeadLetter('job-1')).toEqual({
      retried: true,
      id: 'job-1',
    });
    await expect(controller.retryDeadLetter('missing')).rejects.toThrow(
      NotFoundException,
    );
    expect(retrySpy).toHaveBeenCalledTimes(2);

    expect(await controller.clearDeadLetters()).toEqual({ cleared: 2 });
    expect(clearSpy).toHaveBeenCalledTimes(1);

    expect(controller.clearCache()).toEqual({ cleared: true });
    expect(cache.stats().size).toBe(0);
  });
});
