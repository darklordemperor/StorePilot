import { BadRequestException, PayloadTooLargeException } from '@nestjs/common';
import { Registry } from 'prom-client';
import { anomalous } from './business';
import { BrowserMetrics } from './rum';

describe('business baselines', () => {
  it('does not treat expected campaigns or cold starts as anomalous', () => {
    expect(anomalous(220, 220, 8)).toBe(false);
    expect(anomalous(220, 100, 8)).toBe(true);
    expect(anomalous(0, 220, 3)).toBe(false);
    expect(anomalous(0, 9, 8)).toBe(false);
    expect(anomalous(39, 100, 8)).toBe(true);
  });
});
describe('browser measurement boundary', () => {
  const sample = {
    route: '/dashboard/products/:id',
    device: 'desktop',
    name: 'LCP',
    value: 2500,
  };
  it('exports only the bounded labels', async () => {
    const registry = new Registry();
    const rum = new BrowserMetrics(registry);
    rum.record(sample, 100);
    expect(await registry.metrics()).toContain(
      'route="/dashboard/products/:id"',
    );
  });
  it('rejects unexpected personal fields, unbounded labels and invalid values', () => {
    const rum = new BrowserMetrics(new Registry());
    for (const change of [
      { device: 'phone123' },
      { route: '/dashboard/products/999' },
      { name: 'error text' },
      { value: NaN },
      { value: -1 },
      { value: 120001 },
      { email: 'x' },
      { name: 'exception', value: 2 },
    ]) {
      expect(() => rum.record({ ...sample, ...change }, 100)).toThrow(
        BadRequestException,
      );
    }
    for (const n of [257, 0, NaN])
      expect(() => rum.record(sample, n)).toThrow(PayloadTooLargeException);
  });
});
