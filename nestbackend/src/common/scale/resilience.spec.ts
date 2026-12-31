jest.mock('../../metrics/metrics.service', () => ({
  MetricsService: class {},
}));
import { EventEmitter } from 'node:events';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { postWebhook } from '../../webhooks/webhook-request';
import { MetricsController } from '../../metrics/metrics.controller';
import {
  Circuit,
  RequestBudget,
  webhookCircuit,
  circuitMetrics,
} from './resilience';

it('bounds retries, admits only one half-open probe and recovers', async () => {
  const c = new Circuit(2, 100);
  const clock = jest.spyOn(Date, 'now').mockReturnValue(900);
  try {
    const fail = jest.fn(() => Promise.reject(Error('down')));
    for (let i = 0; i < 3; i++)
      await expect(c.run(fail)).rejects.toThrow('down');
    expect(c.state()).toBe('open');
    await expect(c.run(fail)).rejects.toThrow('unavailable');
    expect(fail).toHaveBeenCalledTimes(3);
    clock.mockReturnValue(1100);
    const probe = c.run(() => Promise.resolve(1));
    expect(c.state()).toBe('half-open');
    await expect(c.run(fail)).rejects.toThrow('unavailable');
    await probe;
    expect(c.state()).toBe('closed');
    const endpoint = webhookCircuit('https://example.org/a');
    expect(webhookCircuit('https://example.org/b')).toBe(endpoint);
    await endpoint.run(
      () => Promise.resolve(503),
      (status) => status >= 500,
    );
    expect(circuitMetrics().open).toBe(0);
  } finally {
    clock.mockRestore();
  }
});
it('sheds analytics without exhausting sales admission and releases on disconnect', () => {
  const budget = new RequestBudget(3, 1);
  const res = new EventEmitter();
  const request = (path: string) =>
    budget.canActivate({
      switchToHttp: () => ({
        getRequest: () => ({ path, method: 'GET' }),
        getResponse: () => res,
      }),
    } as never);
  expect(request('/api/statistics/forecast')).toBe(true);
  expect(() => request('/api/crm/report')).toThrow('capacity');
  expect(request('/api/sales-orders')).toBe(true);
  expect(request('/api/health/ready')).toBe(true);
  res.emit('close');
  res.emit('finish');
  const env = process.env;
  process.env = { ...env, DB_POOL_ROLE: 'reporting' };
  try {
    expect(() => request('/api/sales-orders')).toThrow('Reporting routes');
    expect(request('/api/crm/report')).toBe(true);
    res.emit('finish');
  } finally {
    process.env = env;
  }
  expect(request('/api/statistics/forecast')).toBe(true);
  expect(() => request('/api/statistics/forecast')).toThrow();
});
it('returns a bounded metrics error and recovers', async () => {
  const scrape = jest
    .fn()
    .mockRejectedValueOnce(Error('down'))
    .mockResolvedValue('ok');
  const controller = new MetricsController({
    scrape,
    contentType: () => 'text/plain',
  } as never);
  const res = { setHeader: jest.fn(), send: jest.fn() };
  const token = process.env.METRICS_TOKEN
    ? 'Bearer ' + process.env.METRICS_TOKEN
    : undefined;
  await expect(controller.getMetrics(token, res as never)).rejects.toThrow(
    'Metrics unavailable',
  );
  await controller.getMetrics(token, res as never);
  expect(res.send).toHaveBeenCalledWith('ok');
});
it('aborts a hanging loopback webhook then delivers after recovery', async () => {
  let calls = 0;
  const server = createServer((_req, res) => {
    if (++calls > 1) res.end('ok');
  });
  const prev = process.env.WEBHOOK_ALLOW_PRIVATE_HOSTS;
  process.env.WEBHOOK_ALLOW_PRIVATE_HOSTS = 'true';
  try {
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const url = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
    await expect(postWebhook(url, {}, '')).rejects.toThrow();
    expect((await postWebhook(url, {}, '')).statusCode).toBe(200);
    expect(calls).toBe(2);
  } finally {
    server.closeAllConnections();
    server.close();
    if (prev === undefined) delete process.env.WEBHOOK_ALLOW_PRIVATE_HOSTS;
    else process.env.WEBHOOK_ALLOW_PRIVATE_HOSTS = prev;
  }
}, 10000);

it('admits six overlapping reports on an eight-slot pool while bounding excess traffic', () => {
  const budget = new RequestBudget(8);
  const response = new EventEmitter();
  const admit = (path: string) =>
    budget.canActivate({
      switchToHttp: () => ({
        getRequest: () => ({ path, method: 'GET' }),
        getResponse: () => response,
      }),
    } as never);
  for (let i = 0; i < 6; i++) {
    expect(admit('/api/statistics/branch-performance')).toBe(true);
  }
  expect(() => admit('/api/crm/profile')).toThrow('capacity');
  expect(admit('/api/sales-orders')).toBe(true);
  response.emit('finish');
  expect(admit('/api/crm/profile')).toBe(true);
});
