import { BadRequestException, PayloadTooLargeException } from '@nestjs/common';
import { Histogram, Registry } from 'prom-client';

const routes = new Set([
  '/',
  '/login',
  '/dashboard',
  'other',
  ...['products', 'inventory', 'sales-orders', 'customers'].flatMap(
    (section) => ['/dashboard/' + section, '/dashboard/' + section + '/:id'],
  ),
]);

function assertSampleValue(
  value: unknown,
  name: unknown,
): asserts value is number {
  if (
    typeof value !== 'number' ||
    !Number.isFinite(value) ||
    value < 0 ||
    value > 120000 ||
    (name === 'exception' && value !== 1)
  )
    throw new BadRequestException();
}

export class BrowserMetrics {
  private readonly samples: Histogram<'route' | 'device' | 'name'>;
  constructor(registry: Registry) {
    this.samples = new Histogram({
      name: 'storepilot_rum_value',
      help: 'Browser timings in ms, CLS score or exception events',
      labelNames: ['route', 'device', 'name'],
      buckets: [
        0, 0.01, 0.05, 0.1, 0.25, 0.5, 1, 25, 50, 100, 150, 200, 300, 500, 1000,
        2000, 2500, 4000, 8000, 120000,
      ],
      registers: [registry],
    });
  }
  record(body: unknown, length: number) {
    if (!Number.isSafeInteger(length) || length <= 0 || length > 256)
      throw new PayloadTooLargeException();
    if (!body || typeof body !== 'object' || Object.keys(body).length !== 4)
      throw new BadRequestException();
    const { name, value, route, device } = body as Record<string, unknown>;
    assertSampleValue(value, name);
    if (
      typeof name !== 'string' ||
      !['LCP', 'INP', 'CLS', 'navigation', 'exception', 'fetch'].includes(
        name,
      ) ||
      typeof route !== 'string' ||
      !routes.has(route) ||
      typeof device !== 'string' ||
      !['mobile', 'desktop'].includes(device)
    )
      throw new BadRequestException();
    this.samples.observe({ name, route, device }, value);
  }
}
