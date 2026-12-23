jest.mock('../prisma/prisma.service', () => ({
  PrismaService: class PrismaService {},
}));

jest.mock('./webhook-request', () => ({
  assertWebhookUrl: jest.fn(),
  postWebhook: jest.fn(),
}));

import { NotFoundException } from '@nestjs/common';
import { Role } from '../generated/prisma/enums';
import { postWebhook } from './webhook-request';
import { signWebhookPayload, WebhooksService } from './webhooks.service';

const postMock = jest.mocked(postWebhook);

describe('WebhooksService', () => {
  const owner = {
    userId: 'u-1',
    email: 'owner@local',
    role: Role.OWNER,
    storeId: 's-1',
  };

  function makeService() {
    const prisma = {
      webhookEndpoint: {
        findMany: jest.fn(),
        findUnique: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
        delete: jest.fn(),
      },
      webhookDelivery: {
        findMany: jest.fn(),
        findUnique: jest.fn(),
        create: jest.fn(),
      },
    };
    return { service: new WebhooksService(prisma as never), prisma };
  }

  it('signs payloads deterministically with HMAC-SHA256', () => {
    const sig = signWebhookPayload('top-secret', '{"hello":"world"}');
    expect(sig).toMatch(/^sha256=[0-9a-f]{64}$/);
    expect(signWebhookPayload('top-secret', '{"hello":"world"}')).toBe(sig);
  });

  it('queues deliveries without the secret and delivers them from the job handler', async () => {
    const { prisma } = makeService();
    const jobQueue = {
      register: jest.fn(),
      enqueue: jest.fn().mockResolvedValue(true),
    };
    const service = new WebhooksService(prisma as never, jobQueue as never);
    service.onModuleInit();
    const [type, handler] = jobQueue.register.mock.calls[0] as [
      string,
      (job: unknown, attempt: number) => Promise<void>,
    ];

    const endpoint = {
      id: 'wh-1',
      url: 'https://example.com/hook',
      secret: 'sec',
      isActive: true,
    };
    prisma.webhookEndpoint.findMany.mockResolvedValueOnce([endpoint]);
    const tx = { webhookEndpoint: prisma.webhookEndpoint };
    await service.dispatch(
      's-1',
      'SALE_COMPLETED',
      { orderId: 'so-1' },
      tx as never,
    );
    const job = {
      endpointId: 'wh-1',
      event: 'SALE_COMPLETED',
      payload: { orderId: 'so-1' },
    };
    expect(jobQueue.enqueue).toHaveBeenCalledWith(
      type,
      job,
      {
        name: 'webhook:SALE_COMPLETED:wh-1',
        maxAttempts: 3,
        backoffMs: 1_000,
      },
      tx,
    );

    postMock.mockReset().mockResolvedValue({ statusCode: 503, body: '' });
    {
      prisma.webhookEndpoint.findUnique.mockResolvedValueOnce(endpoint);
      prisma.webhookDelivery.create.mockImplementationOnce(
        ({ data }: { data: unknown }) => Promise.resolve(data),
      );
      await expect(handler(job, 2)).rejects.toThrow('HTTP 503');
      expect(prisma.webhookDelivery.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          attempts: 2,
          success: false,
        }) as unknown,
      });

      // Endpoints disabled or deleted after the event are skipped.
      prisma.webhookEndpoint.findUnique
        .mockResolvedValueOnce({ ...endpoint, isActive: false })
        .mockResolvedValueOnce(null);
      await handler(job, 1);
      await handler(job, 1);
      expect(postMock).toHaveBeenCalledTimes(1);
    }
  });

  it('manages endpoints, dispatches signed deliveries, and retries failures', async () => {
    const { service, prisma } = makeService();
    prisma.webhookEndpoint.findMany.mockResolvedValueOnce([{ id: 'wh-1' }]);
    expect(await service.findAll({}, owner)).toEqual([{ id: 'wh-1' }]);

    prisma.webhookEndpoint.create.mockResolvedValueOnce({
      id: 'wh-1',
      url: 'https://example.com/hook',
    });
    expect(
      await service.create(
        {
          storeId: 's-1',
          url: 'https://example.com/hook',
          events: ['sale_completed'],
        },
        owner,
      ),
    ).toEqual({ id: 'wh-1', url: 'https://example.com/hook' });

    prisma.webhookEndpoint.findUnique.mockResolvedValueOnce(null);
    await expect(service.update('missing', {}, owner)).rejects.toThrow(
      NotFoundException,
    );

    prisma.webhookEndpoint.findUnique.mockResolvedValueOnce({
      id: 'wh-1',
      storeId: 's-1',
    });
    prisma.webhookEndpoint.update.mockResolvedValueOnce({
      id: 'wh-1',
      isActive: false,
    });
    expect(await service.update('wh-1', { isActive: false }, owner)).toEqual({
      id: 'wh-1',
      isActive: false,
    });

    postMock.mockReset().mockResolvedValue({ statusCode: 200, body: 'ok' });
    {
      prisma.webhookEndpoint.findMany.mockResolvedValueOnce([
        { id: 'wh-1', url: 'https://example.com/hook', secret: 'sec' },
      ]);
      prisma.webhookDelivery.create.mockResolvedValueOnce({
        id: 'del-1',
        success: true,
      });
      const dispatched = await service.dispatch('s-1', 'SALE_COMPLETED', {
        orderId: 'so-1',
      });
      expect(dispatched).toEqual([{ endpointId: 'wh-1', success: true }]);

      prisma.webhookDelivery.findUnique.mockResolvedValueOnce({
        id: 'del-1',
        event: 'SALE_COMPLETED',
        payload: { orderId: 'so-1' },
        attempts: 1,
        webhookEndpoint: {
          id: 'wh-1',
          storeId: 's-1',
          url: 'https://example.com/hook',
          secret: 'sec',
        },
      });
      prisma.webhookDelivery.create.mockResolvedValueOnce({
        id: 'del-2',
        success: true,
        attempts: 2,
      });
      expect(await service.retryDelivery('del-1', owner)).toEqual({
        id: 'del-2',
        success: true,
        attempts: 2,
      });
    }

    prisma.webhookEndpoint.findUnique.mockResolvedValueOnce({
      id: 'wh-1',
      storeId: 's-1',
    });
    prisma.webhookDelivery.findMany.mockResolvedValueOnce([{ id: 'del-1' }]);
    expect(await service.deliveries('wh-1', owner)).toEqual([{ id: 'del-1' }]);

    prisma.webhookEndpoint.findUnique.mockResolvedValueOnce({
      id: 'wh-1',
      storeId: 's-1',
    });
    prisma.webhookEndpoint.delete.mockResolvedValueOnce({ id: 'wh-1' });
    expect(await service.remove('wh-1', owner)).toEqual({ id: 'wh-1' });
  });
});
