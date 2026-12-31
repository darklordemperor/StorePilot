import { isTransactionConflict } from '../../prisma/transaction-retry';
import {
  ArgumentsHost,
  Catch,
  ConflictException,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  InternalServerErrorException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Request, Response } from 'express';
import { randomUUID } from 'node:crypto';
import type { CurrentUser } from '../../auth/current-user.decorator';
import { ApiErrorLog } from './api-error-log';
import { routeName } from '../../metrics/tracing';

type ErrorResponseBody = {
  error?: string;
  message?: string | string[];
  code?: string;
};

export const API_ERROR_ID_HEADER = 'X-Error-Id';

@Catch()
export class ApiExceptionFilter implements ExceptionFilter {
  constructor(private readonly errorLog = new ApiErrorLog()) {}

  async catch(exception: unknown, host: ArgumentsHost) {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<Request & { user?: CurrentUser }>();
    const mappedException = this.mapException(exception);
    const statusCode = mappedException.getStatus();
    const body = mappedException.getResponse();
    const responseBody =
      typeof body === 'object' && body !== null
        ? (body as ErrorResponseBody)
        : ({ message: body } as ErrorResponseBody);
    const code =
      responseBody.code ?? this.toCode(responseBody.error, statusCode);
    const timestamp = new Date().toISOString();
    const route = routeName(request);
    const id = randomUUID();

    await this.errorLog.write({
      id,
      timestamp,
      code,
      statusCode,
      method: request.method,
      route: route === 'unmatched' ? null : route,
      ...(request.user?.storeId ? { storeId: request.user.storeId } : {}),
      ...(response.getHeader?.('X-Request-Id')
        ? { requestId: String(response.getHeader('X-Request-Id')) }
        : {}),
      userId: request.user?.userId ?? null,
    });

    // A stream can commit or disconnect while the error log is being written.
    if (response.destroyed || response.writableEnded) return;
    if (response.headersSent) {
      response.end();
      return;
    }
    response.setHeader(API_ERROR_ID_HEADER, id);
    response.status(statusCode).json({
      statusCode,
      code,
      message:
        responseBody.message ??
        responseBody.error ??
        mappedException.message ??
        'Request failed',
      path: route,
      timestamp,
    });
  }

  private mapException(exception: unknown): HttpException {
    if (exception instanceof HttpException) {
      return exception;
    }

    if (
      exception instanceof Error &&
      /^(timeout exceeded when trying to connect|Connection terminated due to connection timeout|Timed out fetching a new connection)/i.test(
        exception.message,
      )
    ) {
      return new ServiceUnavailableException('Database capacity reached');
    }
    if (isTransactionConflict(exception)) {
      return new ConflictException({
        code: 'TRANSACTION_CONFLICT',
        message: 'Transaction conflicted with another update',
      });
    }

    if (this.isPrismaKnownRequestError(exception)) {
      if (['P2024', 'P1001', 'P1002'].includes(exception.code))
        return new ServiceUnavailableException('Database unavailable');
      if (exception.code === 'P2002') {
        return new ConflictException({
          code: 'CONFLICT',
          message: 'A record with these details already exists',
        });
      }

      if (exception.code === 'P2025') {
        return new NotFoundException({
          code: 'NOT_FOUND',
          message: 'Requested record was not found',
        });
      }

      return new ConflictException({
        code: 'DATABASE_REQUEST_FAILED',
        message: 'Database request failed',
      });
    }

    return new InternalServerErrorException({
      code: 'INTERNAL_SERVER_ERROR',
      message: 'Internal server error',
    });
  }

  private isPrismaKnownRequestError(
    exception: unknown,
  ): exception is { code: string } {
    return (
      typeof exception === 'object' &&
      exception !== null &&
      'code' in exception &&
      typeof (exception as { code?: unknown }).code === 'string' &&
      (exception as { clientVersion?: unknown }).clientVersion !== undefined
    );
  }

  private toCode(error: string | undefined, statusCode: number) {
    if (error) {
      return error
        .replace(/([a-z])([A-Z])/g, '$1_$2')
        .replace(/[^a-zA-Z0-9]+/g, '_')
        .replace(/^_+|_+$/g, '')
        .toUpperCase();
    }

    return (
      (HttpStatus as Record<number, string>)[statusCode] ?? 'REQUEST_FAILED'
    );
  }
}
