import type { ArgumentsHost } from '@nestjs/common';
import { HttpStatus } from '@nestjs/common';
import { PrismaExceptionFilter } from './prisma-exception.filter';

jest.mock('../../generated/prisma/client', () => ({
  Prisma: {
    PrismaClientKnownRequestError: class PrismaClientKnownRequestError extends Error {
      code: string;
      constructor(message: string, { code }: { code: string }) {
        super(message);
        this.code = code;
      }
    },
  },
}));

describe('PrismaExceptionFilter', () => {
  const filter = new PrismaExceptionFilter();

  function makeHost() {
    const json = jest.fn();
    const status = jest.fn().mockReturnValue({ json });
    const host = {
      switchToHttp: () => ({
        getResponse: () => ({ status }),
        getRequest: () => ({ url: '/api/test' }),
      }),
    } as unknown as ArgumentsHost;
    return { host, status, json };
  }

  it.each([
    [
      'P2002',
      HttpStatus.CONFLICT,
      'A record with these details already exists',
    ],
    ['P2025', HttpStatus.NOT_FOUND, 'Requested record was not found'],
    ['P2003', HttpStatus.CONFLICT, 'Database request failed'],
  ])(
    'maps Prisma error %s to HTTP %s',
    (code, expectedStatus, expectedMessage) => {
      const { host, status, json } = makeHost();
      filter.catch({ code, message: 'Prisma failure' } as never, host);

      expect(status).toHaveBeenCalledWith(expectedStatus);
      expect(json).toHaveBeenCalledWith(
        expect.objectContaining({
          statusCode: expectedStatus,
          message: expectedMessage,
        }),
      );
    },
  );
});
