jest.mock('../prisma/prisma.service', () => ({
  PrismaService: class PrismaService {},
}));

import { CacheService } from '../common/scale/cache.service';
import { JobQueueService } from '../common/scale/job-queue.service';
import { MetricsService, normalizeMetricsRoute } from './metrics.service';

describe('MetricsService (Prometheus)', () => {
  it('normalizes UUID path segments to prevent metric cardinality explosion', () => {
    expect(
      normalizeMetricsRoute(
        '/api/sales-orders/123e4567-e89b-12d3-a456-426614174000?limit=20',
      ),
    ).toBe('/api/sales-orders/:id');
  });

  it('records HTTP RED metrics and exports cache and job-queue gauges', async () => {
    const cache = new CacheService();
    cache.set('stats:test', { ok: true }, 5_000);
    cache.get('stats:test');
    const stats = jest
      .fn()
      .mockResolvedValueOnce({
        queued: 3,
        active: 2,
        deadLetters: 1,
        waitingSeconds: 40,
      })
      .mockRejectedValueOnce(new Error('database offline'));
    const queue = { stats } as unknown as JobQueueService;
    const metrics = new MetricsService(cache, queue);

    metrics.recordHttpRequest('GET', '/api/products', 200, 0.042);
    const output = await metrics.scrape();

    expect(output).toContain('storepilot_http_requests_total');
    expect(output).toContain(
      'storepilot_http_requests_total{method="GET",route="/api/products",status_code="200"} 1',
    );
    expect(output).toContain('storepilot_http_request_duration_seconds_count');
    expect(output).toContain('storepilot_cache_entries 1');
    expect(output).toContain('storepilot_cache_hits_total 1');
    expect(output).toContain('storepilot_job_queue_depth 3');
    expect(output).toContain('storepilot_job_queue_waiting_seconds 40');
    expect(output).toContain('storepilot_job_queue_active 2');
    expect(output).toContain('storepilot_job_queue_dead_letters 1');
    expect(stats).toHaveBeenCalledTimes(1);

    // A failed queue query keeps the last values and the rest of the scrape.
    const duringOutage = await metrics.scrape();
    expect(duringOutage).toContain('storepilot_job_queue_depth 3');
    expect(duringOutage).toContain('storepilot_http_requests_total');
  });
});
