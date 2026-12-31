import {
  BadRequestException,
  ForbiddenException,
  Logger,
} from '@nestjs/common';
import { mkdtemp, readFile, rm, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ApiErrorLog } from './api-error-log';
import {
  API_ERROR_ID_HEADER,
  ApiExceptionFilter,
} from './api-exception.filter';

function createHost({
  method = 'GET',
  path = '/api/products',
  route,
  userId,
}: { method?: string; path?: string; route?: string; userId?: string } = {}) {
  const json = jest.fn();
  const status = jest.fn(() => ({ json }));
  const setHeader = jest.fn<void, [name: string, value: string]>();

  return {
    response: { status, json, setHeader },
    host: {
      switchToHttp: () => ({
        getResponse: () => ({ status, setHeader }),
        getRequest: () => ({
          originalUrl: path,
          url: path,
          method,
          route: route && { path: route },
          user: userId && { userId },
          headers: { authorization: 'Bearer private-token' },
          body: { password: 'private-password' },
        }),
      }),
    },
  };
}

describe('ApiExceptionFilter', () => {
  let logDirectory: string;
  let logPath: string;
  let filter: ApiExceptionFilter;

  beforeEach(async () => {
    logDirectory = await mkdtemp(join(tmpdir(), 'storepilot-api-errors-'));
    logPath = join(logDirectory, 'logs', 'api-errors.jsonl');
    filter = new ApiExceptionFilter(new ApiErrorLog(logPath));
  });

  afterEach(async () => {
    await rm(logDirectory, { recursive: true, force: true });
  });

  it('does not write another response if headers are committed during logging', async () => {
    const { host, response } = createHost();
    const res = { ...response, headersSent: false, end: jest.fn() };
    const http = host.switchToHttp();
    const logging = filter.catch(new Error('late failure'), {
      switchToHttp: () => ({ ...http, getResponse: () => res }),
    } as never);
    res.headersSent = true;
    await logging;
    expect(res.setHeader).not.toHaveBeenCalled();
    expect(res.status).not.toHaveBeenCalled();
    expect(res.end).toHaveBeenCalledTimes(1);
    expect(await readEntries()).toHaveLength(1);
  });

  async function readEntries() {
    const contents = await readFile(logPath, 'utf8');
    return contents
      .trimEnd()
      .split('\n')
      .map((line) => JSON.parse(line) as { id: string; timestamp: string });
  }

  it.each([
    new Error('timeout exceeded when trying to connect'),
    { code: 'P2024', clientVersion: '7.7.0' },
  ])('returns a bounded database error for %j', async (exception) => {
    const { host, response } = createHost({ route: '/api/sales-orders' });
    await filter.catch(exception, host as never);
    expect(response.status).toHaveBeenCalledWith(503);
    expect(response.json).toHaveBeenCalledWith(
      expect.objectContaining({
        statusCode: 503,
        path: '/api/sales-orders',
        code: 'SERVICE_UNAVAILABLE',
      }),
    );
  });

  it.each([
    { code: 'P2034', clientVersion: '7.7.0' },
    { cause: { originalCode: '40001' } },
    {
      code: 'P2010',
      meta: { driverAdapterError: { cause: { originalCode: '40P01' } } },
    },
  ])('returns a safe conflict after retry exhaustion for %j', async (error) => {
    const { host, response } = createHost({ route: '/api/products' });
    await filter.catch(error, host as never);
    expect(response.status).toHaveBeenCalledWith(409);
    expect(response.json).toHaveBeenCalledWith(
      expect.objectContaining({
        statusCode: 409,
        code: 'TRANSACTION_CONFLICT',
        message: 'Transaction conflicted with another update',
        path: '/api/products',
        timestamp: expect.any(String) as unknown,
      }),
    );
  });

  it('formats validation errors and logs an anonymous request without credentials', async () => {
    const { host, response } = createHost({
      method: 'POST',
      path: '/api/auth/login?private=secret-query',
      route: '/api/auth/login',
    });
    const exception = new BadRequestException({
      message: ['email must be an email'],
      error: 'Bad Request',
      statusCode: 400,
    });

    await filter.catch(exception, host as never);

    const entries = await readEntries();
    expect(entries).toEqual([
      {
        id: expect.stringMatching(/^[\da-f-]{36}$/i) as unknown,
        timestamp: expect.stringMatching(/Z$/) as unknown,
        code: 'BAD_REQUEST',
        statusCode: 400,
        method: 'POST',
        route: '/api/auth/login',
        userId: null,
      },
    ]);

    expect(response.setHeader).toHaveBeenCalledWith(
      API_ERROR_ID_HEADER,
      entries[0].id,
    );
    expect(response.status).toHaveBeenCalledWith(400);
    expect(response.json).toHaveBeenCalledWith({
      statusCode: 400,
      code: 'BAD_REQUEST',
      message: ['email must be an email'],
      path: '/api/auth/login',
      timestamp: entries[0].timestamp,
    });
  });

  it('keeps forbidden responses explicit and logs the authenticated user and route template', async () => {
    const { host, response } = createHost({
      path: '/api/users/target-user',
      route: '/api/users/:id',
      userId: 'acting-user',
    });

    await filter.catch(new ForbiddenException(), host as never);

    expect(response.status).toHaveBeenCalledWith(403);
    expect(response.json).toHaveBeenCalledWith(
      expect.objectContaining({
        statusCode: 403,
        code: 'FORBIDDEN',
        message: 'Forbidden',
        path: '/api/users/:id',
      }),
    );
    expect(await readEntries()).toEqual([
      expect.objectContaining({
        route: '/api/users/:id',
        userId: 'acting-user',
      }),
    ]);
  });

  it('appends one record with a distinct ID for each concurrent error', async () => {
    const responseIds = await Promise.all(
      Array.from({ length: 10 }, async () => {
        const { host, response } = createHost();
        await filter.catch(new Error('internal diagnostic'), host as never);
        return response.setHeader.mock.calls[0][1];
      }),
    );

    const entries = await readEntries();
    expect(entries).toHaveLength(10);
    expect(new Set(entries.map((entry) => entry.id)).size).toBe(10);
    expect(new Set(responseIds)).toEqual(
      new Set(entries.map((entry) => entry.id)),
    );
    expect(entries).toEqual(
      expect.arrayOf(
        expect.objectContaining({
          statusCode: 500,
          code: 'INTERNAL_SERVER_ERROR',
          route: null,
        }),
      ),
    );
  });

  it('still responds when writing fails and can log later errors', async () => {
    const logger = jest.spyOn(Logger.prototype, 'error').mockImplementation();
    const blockingFile = join(logDirectory, 'logs');

    try {
      await writeFile(blockingFile, '');
      const { host, response } = createHost();
      await filter.catch(new BadRequestException(), host as never);
      expect(response.status).toHaveBeenCalledWith(400);
      expect(logger).toHaveBeenCalledTimes(1);

      await unlink(blockingFile);
      await filter.catch(new BadRequestException(), host as never);
      expect(await readEntries()).toHaveLength(1);
    } finally {
      logger.mockRestore();
    }
  });

  it('maps Prisma P2002, P2025, generic Prisma errors, and unexpected non-HTTP errors', async () => {
    const log = { write: jest.fn().mockResolvedValue(undefined) };
    const filter = new ApiExceptionFilter(log as never);
    const makeHost = () => {
      const json = jest.fn();
      const status = jest.fn().mockReturnValue({ json });
      const setHeader = jest.fn();
      return {
        status,
        json,
        host: {
          switchToHttp: () => ({
            getResponse: () => ({ status, setHeader }),
            getRequest: () => ({ method: 'POST', url: '/api/test' }),
          }),
        } as never,
      };
    };

    const h1 = makeHost();
    await filter.catch({ code: 'P2002', clientVersion: '7.7.0' }, h1.host);
    expect(h1.status).toHaveBeenCalledWith(409);

    const h2 = makeHost();
    await filter.catch({ code: 'P2025', clientVersion: '7.7.0' }, h2.host);
    expect(h2.status).toHaveBeenCalledWith(404);

    const h3 = makeHost();
    await filter.catch({ code: 'P2003', clientVersion: '7.7.0' }, h3.host);
    expect(h3.status).toHaveBeenCalledWith(409);

    const h4 = makeHost();
    await filter.catch(new Error('boom'), h4.host);
    expect(h4.status).toHaveBeenCalledWith(500);
  });
});
