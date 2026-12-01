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

  async function readEntries() {
    const contents = await readFile(logPath, 'utf8');
    return contents
      .trimEnd()
      .split('\n')
      .map((line) => JSON.parse(line) as { id: string; timestamp: string });
  }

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
      path: '/api/auth/login?private=secret-query',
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
        path: '/api/users/target-user',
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
});
