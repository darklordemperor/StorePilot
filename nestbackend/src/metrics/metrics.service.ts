import { Injectable, Optional } from '@nestjs/common';
import {
  collectDefaultMetrics,
  Counter,
  Gauge,
  Histogram,
  Registry,
} from 'prom-client';
import { CacheService } from '../common/scale/cache.service';
import { JobQueueService } from '../common/scale/job-queue.service';

const UUID_SEGMENT =
  /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

export function normalizeMetricsRoute(rawPath: string): string {
  const pathOnly = rawPath.split('?')[0] || '/';
  return pathOnly.replace(UUID_SEGMENT, ':id');
}

@Injectable()
export class MetricsService {
  readonly registry = new Registry();
  private readonly httpRequestsTotal: Counter<
    'method' | 'route' | 'status_code'
  >;
  private readonly httpRequestDuration: Histogram<
    'method' | 'route' | 'status_code'
  >;

  constructor(
    @Optional() private readonly cache?: CacheService,
    @Optional() private readonly jobQueue?: JobQueueService,
  ) {
    if (process.env.NODE_ENV !== 'test') {
      collectDefaultMetrics({
        register: this.registry,
        prefix: 'storepilot_',
      });
    }

    this.httpRequestsTotal = new Counter({
      name: 'storepilot_http_requests_total',
      help: 'Total HTTP requests processed by StorePilot API',
      labelNames: ['method', 'route', 'status_code'],
      registers: [this.registry],
    });

    this.httpRequestDuration = new Histogram({
      name: 'storepilot_http_request_duration_seconds',
      help: 'HTTP request latency in seconds',
      labelNames: ['method', 'route', 'status_code'],
      buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5],
      registers: [this.registry],
    });

    new Gauge({
      name: 'storepilot_cache_entries',
      help: 'Current number of entries in the analytics cache',
      registers: [this.registry],
      collect: function collectCacheSize(this: Gauge) {
        this.set(cache?.stats().size ?? 0);
      },
    });

    new Gauge({
      name: 'storepilot_cache_hits_total',
      help: 'Cumulative analytics cache hits',
      registers: [this.registry],
      collect: function collectCacheHits(this: Gauge) {
        this.set(cache?.stats().hits ?? 0);
      },
    });

    new Gauge({
      name: 'storepilot_cache_misses_total',
      help: 'Cumulative analytics cache misses',
      registers: [this.registry],
      collect: function collectCacheMisses(this: Gauge) {
        this.set(cache?.stats().misses ?? 0);
      },
    });

    // The queue gauges share one query per scrape. If it fails they keep
    // their last values, so the other metrics still export.
    let pendingStats: ReturnType<JobQueueService['stats']> | undefined;
    const queueStats = async () => {
      if (!jobQueue) return null;
      pendingStats ??= jobQueue.stats().finally(() => {
        pendingStats = undefined;
      });
      return pendingStats.catch(() => null);
    };

    new Gauge({
      name: 'storepilot_job_queue_depth',
      help: 'Number of queued background jobs waiting to execute',
      registers: [this.registry],
      collect: async function collectQueueDepth(this: Gauge) {
        const stats = await queueStats();
        if (stats) this.set(stats.queued);
      },
    });

    new Gauge({
      name: 'storepilot_job_queue_waiting_seconds',
      help: 'How long the oldest due background job has waited',
      registers: [this.registry],
      collect: async function collectQueueWait(this: Gauge) {
        const stats = await queueStats();
        if (stats) this.set(stats.waitingSeconds);
      },
    });

    new Gauge({
      name: 'storepilot_job_queue_active',
      help: 'Number of currently executing background jobs',
      registers: [this.registry],
      collect: async function collectQueueActive(this: Gauge) {
        const stats = await queueStats();
        if (stats) this.set(stats.active);
      },
    });

    new Gauge({
      name: 'storepilot_job_queue_dead_letters',
      help: 'Number of background jobs moved to dead-letter queue',
      registers: [this.registry],
      collect: async function collectQueueDlq(this: Gauge) {
        const stats = await queueStats();
        if (stats) this.set(stats.deadLetters);
      },
    });
  }

  recordHttpRequest(
    method: string,
    rawPath: string,
    statusCode: number,
    durationSeconds: number,
  ): void {
    const labels = {
      method: method.toUpperCase(),
      route: normalizeMetricsRoute(rawPath),
      status_code: String(statusCode),
    };
    this.httpRequestsTotal.inc(labels);
    this.httpRequestDuration.observe(labels, Math.max(0, durationSeconds));
  }

  async scrape(): Promise<string> {
    return this.registry.metrics();
  }

  contentType(): string {
    return this.registry.contentType;
  }
}
