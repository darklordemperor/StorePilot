jest.mock('../../prisma/prisma.service', () => ({
  PrismaService: class PrismaService {},
}));

import { setTimeout as delay } from 'node:timers/promises';
import { JobQueueService } from './job-queue.service';

interface Row {
  id: string;
  status: string;
  attempts: number;
  runAt: Date;
  dedupeKey?: string;
  finishedAt?: Date | null;
  createdAt: Date;
  [key: string]: unknown;
}

/** In-memory table; the real claim SQL is covered by background-worker.e2e-spec. */
function fakePrisma() {
  const rows: Row[] = [];
  const matches = (row: Row, where: Record<string, unknown>) =>
    Object.entries(where).every(([key, value]) =>
      value && typeof value === 'object' && 'lt' in value
        ? (row[key] as Date) < (value.lt as Date)
        : row[key] === value,
    );
  const backgroundJob = {
    createMany: jest.fn(({ data }: { data: Partial<Row>[] }) => {
      const fresh = data.filter(
        (item) =>
          !item.dedupeKey ||
          !rows.some((row) => row.dedupeKey === item.dedupeKey),
      );
      for (const item of fresh) {
        rows.push({
          id: `job-${rows.length + 1}`,
          status: 'PENDING',
          attempts: 0,
          createdAt: new Date(),
          ...item,
        } as Row);
      }
      return Promise.resolve({ count: fresh.length });
    }),
    updateMany: jest.fn(
      (args: { where: Record<string, unknown>; data: Partial<Row> }) => {
        const found = rows.filter((row) => matches(row, args.where));
        found.forEach((row) => Object.assign(row, args.data));
        return Promise.resolve({ count: found.length });
      },
    ),
    deleteMany: jest.fn(({ where }: { where: Record<string, unknown> }) => {
      const found = rows.filter((row) => matches(row, where));
      found.forEach((row) => rows.splice(rows.indexOf(row), 1));
      return Promise.resolve({ count: found.length });
    }),
    findMany: jest.fn(({ where }: { where: Record<string, unknown> }) =>
      Promise.resolve(rows.filter((row) => matches(row, where))),
    ),
    aggregate: jest.fn(() => {
      const waiting = rows.filter((row) => row.status === 'PENDING');
      return Promise.resolve({ _min: { runAt: waiting[0]?.runAt ?? null } });
    }),
    groupBy: jest.fn(() =>
      Promise.resolve(
        [...new Set(rows.map((row) => row.status))].map((status) => ({
          status,
          _count: { _all: rows.filter((row) => row.status === status).length },
        })),
      ),
    ),
  };
  const $queryRaw = jest.fn(
    (_sql: TemplateStringsArray, ...args: unknown[]) => {
      const limit = args.find((arg) => typeof arg === 'number') ?? 0;
      const due = rows
        .filter((row) => row.status === 'PENDING' && row.runAt <= new Date())
        .slice(0, limit);
      due.forEach((row) => {
        row.status = 'RUNNING';
        row.attempts += 1;
      });
      return Promise.resolve(due.map((row) => ({ ...row })));
    },
  );
  return { rows, prisma: { backgroundJob, $queryRaw } };
}

describe('JobQueueService', () => {
  const originalFlag = process.env.JOB_PROCESSING_ENABLED;
  const originalPoll = process.env.JOB_QUEUE_POLL_MS;
  const started: JobQueueService[] = [];

  function createQueue(prisma: unknown, processing: boolean) {
    process.env.JOB_PROCESSING_ENABLED = String(processing);
    process.env.JOB_QUEUE_POLL_MS = '100';
    const queue = new JobQueueService(prisma as never);
    queue.onApplicationBootstrap();
    started.push(queue);
    return queue;
  }

  afterEach(async () => {
    await Promise.all(started.splice(0).map((q) => q.onModuleDestroy()));
    if (originalFlag === undefined) delete process.env.JOB_PROCESSING_ENABLED;
    else process.env.JOB_PROCESSING_ENABLED = originalFlag;
    if (originalPoll === undefined) delete process.env.JOB_QUEUE_POLL_MS;
    else process.env.JOB_QUEUE_POLL_MS = originalPoll;
  });

  it('only stores jobs when processing is disabled, and another process runs them', async () => {
    const { rows, prisma } = fakePrisma();
    const api = createQueue(prisma, false);
    const apiHandler = jest.fn().mockResolvedValue(undefined);
    api.register('greet', apiHandler);
    await api.enqueue('greet', { to: 'worker', skipped: undefined });
    await delay(150);
    expect(prisma.$queryRaw).not.toHaveBeenCalled();
    rows[0].runAt = new Date(Date.now() - 60_000);
    expect(await api.stats()).toMatchObject({
      queued: 1,
      completed: 0,
      waitingSeconds: 60,
    });

    const worker = createQueue(prisma, true);
    const workerHandler = jest.fn().mockResolvedValue(undefined);
    worker.register('greet', workerHandler);
    await delay(150);
    expect(apiHandler).not.toHaveBeenCalled();
    expect(workerHandler).toHaveBeenCalledWith({ to: 'worker' }, 1);
    expect(rows[0].status).toBe('COMPLETED');
    expect(await api.stats()).toMatchObject({
      queued: 0,
      completed: 1,
      waitingSeconds: 0,
    });
  });

  it('retries with backoff, moves exhausted jobs to the DLQ, and can retry or clear them', async () => {
    const { rows, prisma } = fakePrisma();
    const queue = createQueue(prisma, true);
    const flaky = jest
      .fn()
      .mockRejectedValueOnce(new Error('transient error'))
      .mockResolvedValue(undefined);
    let broken = true;
    queue.register('flaky', flaky);
    queue.register('fails', () =>
      broken
        ? Promise.reject(new Error('permanent failure'))
        : Promise.resolve(),
    );
    await queue.enqueue('flaky', {}, { maxAttempts: 3, backoffMs: 50 });
    await queue.enqueue(
      'fails',
      {},
      { name: 'always-fails', maxAttempts: 2, backoffMs: 50 },
    );
    await queue.enqueue('unknown', {}, { maxAttempts: 1 });
    await delay(500);

    expect(flaky.mock.calls.map((call: unknown[]) => call[1])).toEqual([1, 2]);
    const dead = await queue.getDeadLetters();
    expect(dead).toEqual([
      expect.objectContaining({
        name: 'always-fails',
        error: 'permanent failure',
        attempts: 2,
      }),
      expect.objectContaining({
        name: 'unknown',
        error: 'No handler registered for job type "unknown"',
      }),
    ]);
    expect(await queue.stats()).toMatchObject({ failed: 2, deadLetters: 2 });

    broken = false;
    expect(await queue.retryDeadLetter('missing')).toBe(false);
    expect(await queue.retryDeadLetter(dead[0].id)).toBe(true);
    await delay(150);
    expect(rows.find((row) => row.id === dead[0].id)?.status).toBe('COMPLETED');
    expect(await queue.clearDeadLetters()).toBe(1);
    expect(await queue.getDeadLetters()).toEqual([]);
  });

  it('ignores a repeated dedupe key', async () => {
    const { rows, prisma } = fakePrisma();
    const queue = createQueue(prisma, false);
    expect(await queue.enqueue('digest', {}, { dedupeKey: 'd:1' })).toBe(true);
    expect(await queue.enqueue('digest', {}, { dedupeKey: 'd:1' })).toBe(false);
    expect(rows).toHaveLength(1);
  });

  it('buries a job whose process died on the last attempt instead of running it again', async () => {
    const { rows, prisma } = fakePrisma();
    const queue = createQueue(prisma, true);
    const handler = jest.fn();
    queue.register('once', handler);
    await prisma.backgroundJob.createMany({
      data: [
        {
          type: 'once',
          name: 'once',
          attempts: 1,
          maxAttempts: 1,
          runAt: new Date(),
        },
      ],
    });
    await delay(200);
    expect(handler).not.toHaveBeenCalled();
    expect(rows[0]).toMatchObject({
      status: 'DEAD',
      lastError: 'The process stopped before the last attempt finished',
    });
  });

  it('keeps polling after a database outage and finishes running jobs on shutdown', async () => {
    const { rows, prisma } = fakePrisma();
    prisma.$queryRaw.mockRejectedValueOnce(new Error('database offline'));
    const queue = createQueue(prisma, true);
    let finished = false;
    queue.register('slow', async () => {
      await delay(150);
      finished = true;
    });
    await delay(20);
    await queue.enqueue('slow', {});
    await delay(50);
    await queue.onModuleDestroy();
    expect(finished).toBe(true);
    expect(rows[0].status).toBe('COMPLETED');
  });
});
