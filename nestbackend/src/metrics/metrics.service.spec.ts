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
    const queue = new JobQueueService();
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
    expect(output).toContain('storepilot_job_queue_depth 0');
    queue.onModuleDestroy();
  });
});
