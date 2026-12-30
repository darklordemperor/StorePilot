jest.mock('../../prisma/prisma.service', () => ({ PrismaService: class {} }));
import { OutboxService } from './outbox.service';

it('backs off dispatch failures, resumes promptly and drains on shutdown', async () => {
  const old = process.env.JOB_PROCESSING_ENABLED;
  process.env.JOB_PROCESSING_ENABLED = 'true';
  jest.useFakeTimers();
  try {
    const query = jest
      .fn()
      .mockRejectedValueOnce(new Error('down'))
      .mockResolvedValueOnce([{ count: 2 }])
      .mockResolvedValue([{ count: 0 }]);
    const service = new OutboxService({ $queryRaw: query } as never);
    service.onApplicationBootstrap();
    await jest.advanceTimersByTimeAsync(250);
    expect(query).toHaveBeenCalledTimes(1);
    await jest.advanceTimersByTimeAsync(500);
    expect(query.mock.calls.length).toBeGreaterThanOrEqual(3);
    await service.onModuleDestroy();
    query.mockClear();
    await jest.advanceTimersByTimeAsync(1000);
    expect(query).not.toHaveBeenCalled();
    expect(await service.snapshot()).toEqual({ count: 0 });
  } finally {
    jest.useRealTimers();
    if (old === undefined) delete process.env.JOB_PROCESSING_ENABLED;
    else process.env.JOB_PROCESSING_ENABLED = old;
  }
});
