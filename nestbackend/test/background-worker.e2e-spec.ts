import { randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import type { INestApplicationContext } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AppModule } from '../src/app.module';
import { JobQueueService } from '../src/common/scale/job-queue.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { WebhooksService } from '../src/webhooks/webhooks.service';

const databaseUrl = process.env.STOREPILOT_TEST_DATABASE_URL;
const describeWithDatabase = databaseUrl ? describe : describe.skip;

async function waitFor(condition: () => Promise<boolean>, timeoutMs = 10_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await condition()) return true;
    await delay(50);
  }
  return false;
}

// Boots three app instances and waits on real polling intervals.
jest.setTimeout(30_000);

describeWithDatabase('Background worker (e2e)', () => {
  const originalFlag = process.env.JOB_PROCESSING_ENABLED;
  const apps: INestApplicationContext[] = [];
  const received: string[] = [];
  let receiver: Server;
  let api: INestApplicationContext;
  let prisma: PrismaService;
  let storeId: string;
  let endpointId: string;

  async function startProcess(jobProcessingEnabled: boolean) {
    process.env.JOB_PROCESSING_ENABLED = String(jobProcessingEnabled);
    const module = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    const app = module.createNestApplication({ logger: false });
    await app.init();
    apps.push(app);
    return app;
  }

  beforeAll(async () => {
    if (!databaseUrl || !new URL(databaseUrl).pathname.endsWith('_test')) {
      throw new Error('Use a disposable PostgreSQL database named *_test');
    }
    process.env.DATABASE_URL = databaseUrl;
    process.env.JWT_SECRET = randomUUID();
    // The test receiver listens on this machine.
    process.env.WEBHOOK_ALLOW_PRIVATE_HOSTS = 'true';

    receiver = createServer((req, res) => {
      let body = '';
      req.on('data', (chunk: Buffer) => (body += chunk.toString('utf8')));
      req.on('end', () => {
        const parsed = JSON.parse(body) as { data: { orderId: string } };
        received.push(parsed.data.orderId);
        res.end('ok');
      });
    });
    await new Promise<void>((resolve) =>
      receiver.listen(0, '127.0.0.1', resolve),
    );

    api = await startProcess(false);
    prisma = api.get(PrismaService);
    const store = await prisma.store.create({
      data: { name: `Worker e2e ${randomUUID()}` },
    });
    storeId = store.id;
    const { port } = receiver.address() as AddressInfo;
    const endpoint = await prisma.webhookEndpoint.create({
      data: {
        storeId,
        url: `http://127.0.0.1:${port}/hook`,
        secret: 'worker-e2e-secret',
        events: ['SALE_COMPLETED'],
      },
    });
    endpointId = endpoint.id;
  });

  afterAll(async () => {
    if (storeId) await prisma.store.delete({ where: { id: storeId } });
    for (const app of apps) await app.close();
    await new Promise<void>((resolve) => receiver.close(() => resolve()));
    delete process.env.WEBHOOK_ALLOW_PRIVATE_HOSTS;
    if (originalFlag === undefined) delete process.env.JOB_PROCESSING_ENABLED;
    else process.env.JOB_PROCESSING_ENABLED = originalFlag;
  });

  it('leaves jobs from an enqueue-only API for a separate worker to deliver exactly once', async () => {
    const orderIds = Array.from({ length: 20 }, () => randomUUID());
    for (const orderId of orderIds) {
      await api
        .get(WebhooksService)
        .dispatch(storeId, 'SALE_COMPLETED', { orderId });
    }

    await delay(1_500);
    expect(received).toEqual([]);

    // Two workers compete for the same jobs.
    await startProcess(true);
    await startProcess(true);

    expect(
      await waitFor(
        async () =>
          (await prisma.webhookDelivery.count({
            where: { webhookEndpointId: endpointId, success: true },
          })) >= orderIds.length,
      ),
    ).toBe(true);
    await delay(500);
    expect([...received].sort()).toEqual([...orderIds].sort());
  });

  it('recovers a job from a crashed process but not one that is still running', async () => {
    const [abandoned, active] = [randomUUID(), randomUUID()];
    const base = {
      type: 'webhook.deliver',
      name: 'crash-recovery',
      status: 'RUNNING' as const,
      attempts: 1,
    };
    await prisma.backgroundJob.createMany({
      data: [
        {
          ...base,
          id: abandoned,
          lockedAt: new Date(Date.now() - 5 * 60_000),
          payload: {
            endpointId,
            event: 'SALE_COMPLETED',
            payload: { orderId: abandoned },
          },
        },
        {
          ...base,
          id: active,
          lockedAt: new Date(),
          payload: {
            endpointId,
            event: 'SALE_COMPLETED',
            payload: { orderId: active },
          },
        },
      ],
    });
    try {
      expect(
        await waitFor(() => Promise.resolve(received.includes(abandoned))),
      ).toBe(true);
      await delay(1_200);
      expect(received.filter((id) => id === abandoned)).toHaveLength(1);
      expect(received).not.toContain(active);
    } finally {
      await prisma.backgroundJob.deleteMany({
        where: { id: { in: [abandoned, active] } },
      });
    }
  });

  it('runs one job when several processes enqueue the same dedupe key', async () => {
    const dedupeKey = `e2e:${randomUUID()}`;
    const queue = api.get(JobQueueService);
    const results = await Promise.all(
      Array.from({ length: 5 }, () =>
        queue.enqueue(
          'webhook.deliver',
          { endpointId: 'missing' },
          { dedupeKey },
        ),
      ),
    );
    expect(results.filter(Boolean)).toHaveLength(1);
    expect(await prisma.backgroundJob.count({ where: { dedupeKey } })).toBe(1);
    await prisma.backgroundJob.deleteMany({ where: { dedupeKey } });
  });
});
