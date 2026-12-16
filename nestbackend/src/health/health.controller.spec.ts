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
    const jobQueue = new JobQueueService();
    const retrySpy = jest
      .spyOn(jobQueue, 'retryDeadLetter')
      .mockReturnValueOnce(true)
      .mockReturnValueOnce(false);
    const clearSpy = jest
      .spyOn(jobQueue, 'clearDeadLetters')
      .mockReturnValue(2);

    const controller = new HealthController(prisma, cache, jobQueue);

    const health = await controller.check();
    expect(health.status).toBe('ok');
    expect(health.database).toBe('ok');

    const system = await controller.systemStatus();
    expect(system.deadLetters).toEqual([]);
    expect(typeof system.redisConfigured).toBe('boolean');

    expect(controller.retryDeadLetter('job-1')).toEqual({
      retried: true,
      id: 'job-1',
    });
    expect(() => controller.retryDeadLetter('missing')).toThrow(
      NotFoundException,
    );
    expect(retrySpy).toHaveBeenCalledTimes(2);

    expect(controller.clearDeadLetters()).toEqual({ cleared: 2 });
    expect(clearSpy).toHaveBeenCalledTimes(1);

    expect(controller.clearCache()).toEqual({ cleared: true });
    expect(cache.stats().size).toBe(0);

    jobQueue.onModuleDestroy();
  });
});
