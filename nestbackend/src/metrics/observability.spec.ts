jest.mock('../generated/prisma/client', () => ({
  PrismaClient: class PrismaClient {},
}));

import { trace } from '@opentelemetry/api';
import { requestId, remoteParent, routeName } from './tracing';
import { CacheService } from '../common/scale/cache.service';
import { MetricsService } from './metrics.service';
import { PrismaService } from '../prisma/prisma.service';

describe('request correlation and bounded labels', () => {
  it('accepts valid W3C context only', () => {
    const id = 'a'.repeat(32),
      parent = 'b'.repeat(16);
    expect(
      trace.getSpanContext(remoteParent('00-' + id + '-' + parent + '-00'))
        ?.traceId,
    ).toBe(id);
    for (const bad of [
      'bad',
      '00-' + id + '-' + '0'.repeat(16) + '-01',
      '00-' + '0'.repeat(32) + '-' + parent + '-01',
    ]) {
      expect(trace.getSpanContext(remoteParent(bad))).toBeUndefined();
    }
  });
  it('drops arbitrary URL data and invalid request IDs', () => {
    expect(routeName({ originalUrl: '/secret/key?token=leak' } as never)).toBe(
      'unmatched',
    );
    expect(routeName({ route: { path: '/api/users/:id' } } as never)).toBe(
      '/api/users/:id',
    );
    for (const id of ['a'.repeat(65), 'Bearer abc', 'a\nb', 'a.b.c'])
      expect(requestId(id)).not.toBe(id);
  });
  it('exposes both sizes and the latency objective without duplicating registries', async () => {
    const metrics = new MetricsService();
    metrics.recordHttpRequest('GET', '/api/products', 200, 0.29, {
      raw: 4030,
      wire: 300,
    });
    for (let i = 0; i < 2; i++) {
      const out = await metrics.scrape();
      expect(out).toContain('side="raw"} 4030');
      expect(out).toContain('side="wire"} 300');
      expect(out).toContain('le="0.3"');
    }
  });
  it('does not wait for a busy database pool', async () => {
    const query = jest.fn();
    const snapshot: unknown = await PrismaService.prototype.snapshot.call({
      poolLimit: 2,
      budget: { planned: 2, reserve: 10, capacity: 100 },
      pool: { totalCount: 2, idleCount: 0, waitingCount: 2, query },
    });
    expect(query).not.toHaveBeenCalled();
    expect(snapshot).toMatchObject({ pool_waiting: 2, up: 0 });
  });
  it('reports Redis fallback, coalescing and failures without exporting keys', async () => {
    const cache = new CacheService();
    const fail = () => Promise.reject(new Error('test'));
    Object.assign(cache, {
      redis: { get: fail, setPx: fail, delByPrefix: fail, command: fail },
    });
    const load = jest.fn().mockResolvedValue(42);
    const read = () => cache.getOrSet('secret-key', 10000, load);
    expect(await Promise.all([read(), read()])).toEqual([42, 42]);
    expect(load).toHaveBeenCalledTimes(1);
    await read();
    cache.invalidatePrefix('secret');
    await cache.whenInvalidated();
    expect(await cache.snapshot()).toMatchObject({
      redis_up: 0,
      read_errors: 1,
      write_errors: 1,
      invalidation_errors: 1,
      joined: 1,
      l1_hits: 1,
      removed: 1,
    });
    expect(await new MetricsService(cache).scrape()).not.toContain(
      'secret-key',
    );
  });
});
