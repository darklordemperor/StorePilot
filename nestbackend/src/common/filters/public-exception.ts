import { isTransactionConflict } from '../../prisma/transaction-retry';
import {
  ConflictException,
  HttpException,
  InternalServerErrorException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';

// Only application HTTP exceptions carry public text. Never forward driver messages or metadata.
export function publicException(exception: unknown): HttpException {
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

  if (isPrismaKnownRequestError(exception)) {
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

function isPrismaKnownRequestError(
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
