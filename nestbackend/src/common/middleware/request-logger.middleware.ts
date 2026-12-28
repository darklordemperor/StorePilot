import { Injectable, Logger, NestMiddleware } from '@nestjs/common';
import { SpanStatusCode } from '@opentelemetry/api';
import type { NextFunction, Request, Response } from 'express';
import type { CurrentUser } from '../../auth/current-user.decorator';
import { securityEvent } from '../security-logging';
import {
  requestId,
  routeName,
  serverSpan,
  withRequest,
} from '../../metrics/tracing';

@Injectable()
export class RequestLoggerMiddleware implements NestMiddleware {
  private readonly logger = new Logger('HTTP');
  use(
    req: Request & { requestId?: string },
    res: Response,
    next: NextFunction,
  ): void {
    const id = requestId(
      res.getHeader?.('X-Request-Id') ?? req.headers['x-request-id'],
    );
    req.requestId = id;
    res.setHeader('X-Request-Id', id);
    const span = serverSpan(
      req.method,
      req.headers.traceparent as string | undefined,
    );
    const ids = span?.spanContext();
    if (ids) res.setHeader('X-Trace-Id', ids.traceId);
    const started = performance.now();
    let done = false;
    const finish = (aborted: boolean) => {
      if (done) return;
      done = true;
      const route = routeName(req);
      const statusCode = aborted ? 499 : res.statusCode;
      const errorId = res.getHeader?.('X-Error-Id');
      span?.updateName(req.method + ' ' + route).setAttributes({
        'http.route': route,
        'http.response.status_code': statusCode,
        'request.id': id,
      });
      if (statusCode >= 500 || aborted)
        span?.setStatus({ code: SpanStatusCode.ERROR });
      span?.end();
      if (process.env.NODE_ENV === 'test') return;
      const entry = {
        security: securityEvent(
          req.method,
          route,
          statusCode,
          req.user as CurrentUser | undefined,
          Object.hasOwn(req.body ?? {}, 'role'),
        ),
        requestId: id,
        traceId: ids?.traceId,
        spanId: ids?.spanId,
        errorId,
        method: req.method,
        route,
        statusCode,
        durationMs: Math.round(performance.now() - started),
        outcome: aborted
          ? 'aborted'
          : statusCode >= 500
            ? 'server_error'
            : statusCode >= 400
              ? 'client_error'
              : 'success',
      };
      if (statusCode >= 500) this.logger.error(entry);
      else if (statusCode >= 400) this.logger.warn(entry);
      else this.logger.log(entry);
    };
    res.once('finish', () => finish(false));
    res.once('close', () => finish(true));
    withRequest(span, next);
  }
}
