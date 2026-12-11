import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ApiErrorLog } from './api-error-log';

describe('ApiErrorLog', () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'storepilot-error-log-'));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('rotates when maxBytes is exceeded and looks up entries by errorId across archives', async () => {
    const filePath = join(dir, 'api-errors.jsonl');
    const log = new ApiErrorLog(filePath, 150, 2);

    await log.write({
      id: 'err-first-111',
      timestamp: '2026-12-06T01:00:00.000Z',
      code: 'BAD_REQUEST',
      statusCode: 400,
      method: 'POST',
      route: '/api/sales-orders',
      userId: 'user-1',
    });
    await log.write({
      id: 'err-second-222',
      timestamp: '2026-12-06T01:01:00.000Z',
      code: 'INTERNAL_SERVER_ERROR',
      statusCode: 500,
      method: 'GET',
      route: '/api/products',
      userId: 'user-2',
    });

    await expect(stat(`${filePath}.1`)).resolves.toBeDefined();

    const byId = await log.readRecent({ errorId: 'err-first' });
    expect(byId).toHaveLength(1);
    expect(byId[0].id).toBe('err-first-111');

    const serverErrors = await log.readRecent({ statusCode: 500 });
    expect(serverErrors).toHaveLength(1);
    expect(serverErrors[0].id).toBe('err-second-222');

    // Empty / non-existent file and disabled rotation
    const missingLog = new ApiErrorLog(join(dir, 'missing.jsonl'), 0, 0);
    await expect(missingLog.readRecent()).resolves.toEqual([]);
    await missingLog.write({
      id: 'err-third-333',
      timestamp: '2026-12-06T01:02:00.000Z',
      code: 'NOT_FOUND',
      statusCode: 404,
      method: 'GET',
      route: null,
      userId: null,
    });
    const all = await missingLog.readRecent({ limit: 5 });
    expect(all).toHaveLength(1);
  });
});
