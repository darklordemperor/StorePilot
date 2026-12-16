import { gunzipSync } from 'node:zlib';
import type { Request, Response } from 'express';
import {
  resolveCursorOption,
  resolvePaginationSkip,
} from '../dto/pagination-query.dto';
import { resolveMediaStorage } from '../image-upload.util';
import { responseCompressionMiddleware } from '../middleware/compression.middleware';
import { CacheService } from './cache.service';
import { JobQueueService } from './job-queue.service';

describe('System Design Scale Infrastructure', () => {
  it('caches values with TTL, LRU eviction, and prefix invalidation', async () => {
    const cache = new CacheService();
    let calls = 0;

    const first = await cache.getOrSet('stats:a', 5_000, () => {
      calls += 1;
      return Promise.resolve({ total: 100 });
    });
    const second = await cache.getOrSet('stats:a', 5_000, () => {
      calls += 1;
      return Promise.resolve({ total: 200 });
    });

    expect(first).toEqual({ total: 100 });
    expect(second).toEqual({ total: 100 });
    expect(calls).toBe(1);

    cache.set('stats:b', 2, 5_000);
    cache.set('other:c', 3, 5_000);
    expect(cache.invalidatePrefix('stats:')).toBe(2);
    expect(cache.get('stats:a')).toBeUndefined();
    expect(cache.get('other:c')).toBe(3);
    expect(cache.stats().hits).toBeGreaterThanOrEqual(2);
  });

  it('retries failed jobs with backoff and records exhausted jobs in DLQ', async () => {
    const queue = new JobQueueService();
    let flakyAttempts = 0;
    let recovered = false;

    queue.enqueue(
      'flaky-job',
      () => {
        flakyAttempts += 1;
        if (flakyAttempts < 2) {
          return Promise.reject(new Error('transient error'));
        }
        recovered = true;
        return Promise.resolve();
      },
      { maxAttempts: 3, backoffMs: 50 },
    );

    queue.enqueue(
      'always-fails',
      () => Promise.reject(new Error('permanent failure')),
      { maxAttempts: 2, backoffMs: 50 },
    );

    await new Promise((resolve) => setTimeout(resolve, 250));
    queue.onModuleDestroy();

    expect(recovered).toBe(true);
    expect(flakyAttempts).toBe(2);
    expect(queue.stats().completed).toBe(1);
    expect(queue.stats().failed).toBe(1);
    expect(queue.getDeadLetters()[0]?.name).toBe('always-fails');
  });

  it('compresses large JSON payloads with gzip while skipping SSE streams', () => {
    const headers = new Map<string, string>();
    let sentPayload: unknown;
    const res = {
      headersSent: false,
      getHeader: (name: string) => headers.get(name.toLowerCase()),
      setHeader: (name: string, value: string) => {
        headers.set(name.toLowerCase(), value);
      },
      send(this: Response, body: unknown): Response {
        sentPayload = body;
        return this;
      },
    } as unknown as Response;

    headers.set('content-type', 'application/json');
    const next = jest.fn();
    responseCompressionMiddleware(
      {
        path: '/api/sales-orders',
        headers: { 'accept-encoding': 'gzip' },
      } as unknown as Request,
      res,
      next,
    );
    expect(next).toHaveBeenCalled();

    const largeJson = JSON.stringify({ rows: 'x'.repeat(2048) });
    res.send(largeJson);
    expect(headers.get('content-encoding')).toBe('gzip');
    expect(Buffer.isBuffer(sentPayload)).toBe(true);
    expect(gunzipSync(sentPayload as Buffer).toString('utf8')).toBe(largeJson);

    // SSE stream must bypass compression
    const sseNext = jest.fn();
    const sseRes = { send: jest.fn() } as unknown as Response;
    const originalSend = sseRes.send;
    responseCompressionMiddleware(
      {
        path: '/api/events/stream',
        headers: { 'accept-encoding': 'br, gzip' },
      } as unknown as Request,
      sseRes,
      sseNext,
    );
    expect(sseNext).toHaveBeenCalled();
    expect(sseRes.send).toBe(originalSend);
  });

  it('resolves cursor keyset pagination options and media storage adapter', () => {
    const cursorId = '11111111-1111-4111-8111-111111111111';
    expect(resolveCursorOption({ cursor: cursorId })).toEqual({ id: cursorId });
    expect(
      resolvePaginationSkip({ cursor: cursorId, page: 3, limit: 20 }),
    ).toBe(1);
    expect(resolvePaginationSkip({ page: 3, limit: 20 })).toBe(40);
    expect(typeof resolveMediaStorage().save).toBe('function');
  });
});
