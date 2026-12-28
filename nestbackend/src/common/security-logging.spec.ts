import { EventEmitter } from 'node:events';
import { Logger } from '@nestjs/common';
import type { Span } from '@opentelemetry/api';
import * as tracing from '../metrics/tracing';
import { MetricsService } from '../metrics/metrics.service';
import { RequestLoggerMiddleware } from './middleware/request-logger.middleware';
import { securityEvent, httpRedaction } from './security-logging';
import pino from 'pino';

jest.mock('../prisma/prisma.service', () => ({ PrismaService: class {} }));

const canary = 'SECURITY_FIXTURE_PRIVATE_8642';
const user = {
  userId: 'operator',
  storeId: 'shop',
  email: canary,
  role: 'OWNER',
};
const privateFields = {
  headers: { authorization: canary, cookie: canary, 'x-api-key': canary },
  body: {
    token: canary,
    password: canary,
    email: canary,
    phone: canary,
    address: canary,
    resetToken: canary,
  },
  query: { secret: canary },
  originalUrl: '/api/resource/' + canary + '?token=' + canary,
};

it('redacts private collections at the Pino sink', () => {
  const lines: string[] = [];
  const logger = pino(
    { redact: httpRedaction },
    {
      write: (line: string) => {
        lines.push(line);
      },
    },
  );
  logger.info({
    req: privateFields,
    res: { headers: { 'set-cookie': canary } },
    requestId: 'trace-this',
  });
  expect(lines.join('')).toContain('trace-this');
  expect(lines.join('')).not.toContain(canary);
});

it.each([200, 403, 500])(
  'keeps %i log, span and metric attributes bounded',
  async (statusCode) => {
    const metrics = new MetricsService();
    const original = process.env.NODE_ENV;
    const span = {
      spanContext: () => ({ traceId: 'trace', spanId: 'span' }),
      updateName: jest.fn().mockReturnThis(),
      setAttributes: jest.fn().mockReturnThis(),
      end: jest.fn(),
      setStatus: jest.fn(),
    };
    jest.spyOn(tracing, 'serverSpan').mockReturnValue(span as unknown as Span);
    const log = jest
      .spyOn(
        Logger.prototype,
        statusCode === 200 ? 'log' : statusCode === 403 ? 'warn' : 'error',
      )
      .mockImplementation();
    try {
      process.env.NODE_ENV = 'production';
      const req = {
        ...privateFields,
        headers: { ...privateFields.headers, 'x-request-id': 'trace-this' },
        user,
        method: 'GET',
        route: { path: '/api/resource/:id' },
      };
      const res = Object.assign(new EventEmitter(), {
        statusCode,
        setHeader: jest.fn(),
      });
      new RequestLoggerMiddleware().use(
        req as never,
        res as never,
        () => undefined,
      );
      res.emit('finish');
      metrics.recordHttpRequest(
        req.method,
        tracing.routeName(req as never),
        statusCode,
        0.02,
      );
      const logs = JSON.stringify(log.mock.calls);
      const spans = JSON.stringify([
        span.updateName.mock.calls,
        span.setAttributes.mock.calls,
        span.setStatus.mock.calls,
      ]);
      expect(logs).toContain('trace-this');
      expect(spans).toContain('trace-this');
      expect(logs + spans + (await metrics.registry.metrics())).not.toContain(
        canary,
      );
      if (statusCode === 403) expect(logs).toContain('access_denied');
    } finally {
      process.env.NODE_ENV = original;
      jest.restoreAllMocks();
    }
  },
);

it.each([
  ['PATCH', '/api/users/:id', 'role_update_request'],
  ['DELETE', '/api/auth/sessions/:id', 'session_revocation'],
  ['POST', '/api/auth/logout-all', 'all_sessions_revocation'],
  ['POST', '/api/api-keys/:id/rotate', 'api_key_rotation'],
])('maps %s %s to a bounded security event', (method, path, action) => {
  const event = securityEvent(method, path, 200, user, true);
  expect(event).toMatchObject({
    actorId: 'operator',
    storeId: 'shop',
    action,
    outcome: 'success',
  });
  expect(JSON.stringify(event)).not.toContain(canary);
});
