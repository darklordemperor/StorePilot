import { EventEmitter } from 'node:events';
import { Logger } from '@nestjs/common';
import { RequestLoggerMiddleware } from './request-logger.middleware';

describe('RequestLoggerMiddleware', () => {
  const originalEnv = process.env.NODE_ENV;

  afterEach(() => {
    process.env.NODE_ENV = originalEnv;
    jest.restoreAllMocks();
  });

  it('assigns X-Request-Id and logs structured JSON outside test env', () => {
    process.env.NODE_ENV = 'production';
    const logSpy = jest.spyOn(Logger.prototype, 'log').mockImplementation();
    const middleware = new RequestLoggerMiddleware();

    const headers: Record<string, string> = {};
    const res = Object.assign(new EventEmitter(), {
      statusCode: 200,
      setHeader: (key: string, value: string) => {
        headers[key] = value;
      },
    });
    const req = {
      headers: {},
      method: 'GET',
      originalUrl: '/api/health?secret=sensitive',
      route: { path: '/api/health' },
      user: { sub: 'u-1' },
    };
    const next = jest.fn();

    middleware.use(req as never, res as never, next);
    expect(next).toHaveBeenCalled();
    expect(headers['X-Request-Id']).toBeTruthy();

    res.emit('finish');
    expect(logSpy).toHaveBeenCalledTimes(1);
    const logged = logSpy.mock.calls[0][0] as unknown;
    expect(JSON.stringify(logged)).not.toMatch(/sensitive|u-1/);
    expect(logged).toMatchObject({
      requestId: headers['X-Request-Id'],
      method: 'GET',
      route: '/api/health',
      statusCode: 200,
      outcome: 'success',
    });
  });

  it('preserves incoming X-Request-Id and stays silent in test env', () => {
    process.env.NODE_ENV = 'test';
    const logSpy = jest.spyOn(Logger.prototype, 'log').mockImplementation();
    const middleware = new RequestLoggerMiddleware();

    const headers: Record<string, string> = {};
    const res = Object.assign(new EventEmitter(), {
      statusCode: 201,
      setHeader: (key: string, value: string) => {
        headers[key] = value;
      },
    });
    const req = {
      headers: { 'x-request-id': 'req-custom-123' },
      method: 'POST',
      url: '/api/sales-orders',
    };
    const next = jest.fn();

    middleware.use(req as never, res as never, next);
    res.emit('finish');

    expect(headers['X-Request-Id']).toBe('req-custom-123');
    expect(logSpy).not.toHaveBeenCalled();
  });
});
