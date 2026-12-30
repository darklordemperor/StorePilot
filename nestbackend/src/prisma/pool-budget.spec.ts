import { Pool, type PoolClient } from 'pg';
import { poolBudget, TimedPool } from './pool-budget';

it('records successful and failed acquisitions for callbacks and promises', async () => {
  const pool = new TimedPool({});
  const release = jest.fn();
  const client = { release } as unknown as PoolClient;
  const error = new Error('acquisition timeout');
  const connect = jest.spyOn(Pool.prototype, 'connect');
  try {
    connect.mockImplementationOnce((cb) => cb(undefined, client, release));
    const done = jest.fn();
    pool.connect(done);
    expect(done).toHaveBeenCalledWith(undefined, client, release);
    connect.mockImplementationOnce((cb) => cb(error, undefined, release));
    pool.connect(done);
    expect(done).toHaveBeenLastCalledWith(error, undefined, release);
    // Jest infers the callback overload. Exercise the promise overload separately.
    const promiseConnect = connect as unknown as jest.SpyInstance<
      Promise<PoolClient>,
      []
    >;
    promiseConnect.mockResolvedValueOnce(client);
    await expect(pool.connect()).resolves.toBe(client);
    promiseConnect.mockRejectedValueOnce(error);
    await expect(pool.connect()).rejects.toBe(error);
    const counts = (await pool.waits.get()).values.filter((v) =>
      v.metricName?.endsWith('_count'),
    );
    expect(counts.map((v) => [v.labels.result, v.value])).toEqual([
      ['ok', 2],
      ['error', 2],
    ]);
  } finally {
    connect.mockRestore();
    await pool.end();
  }
});

it('shares an explicit ceiling across all process roles including rollout replicas', () => {
  const env = {
    DB_API_REPLICAS: '4',
    DB_WORKER_REPLICAS: '2',
    DB_SCHEDULED_REPLICAS: '1',
    DB_RESERVED_CONNECTIONS: '18',
  };
  for (const [role, max] of [
    ['api', 15],
    ['worker', 10],
    ['scheduled', 2],
  ] as const) {
    expect(poolBudget({ ...env, DB_POOL_ROLE: role })).toMatchObject({
      planned: 82,
      max,
      role,
      reserve: 18,
    });
  }
  expect(() => poolBudget({ ...env, DB_API_REPLICAS: '5' })).toThrow('exceeds');
});
it.each([
  { DB_POOL_ROLE: 'other' },
  { DB_POOL_MAX: '0' },
  { DB_STATEMENT_TIMEOUT_MS: 'NaN' },
  { DB_POOL_CONNECT_TIMEOUT_MS: '-1' },
  { DB_POOL_IDLE_MS: '1.5' },
  { DB_API_REPLICAS: '0' },
  { DB_RESERVED_CONNECTIONS: '0' },
])('rejects unsafe configuration %j', (env) => {
  expect(() => poolBudget(env)).toThrow();
});

it('reserves capacity for each report replica', () => {
  const env = {
    DB_POOL_ROLE: 'reporting',
    DB_POOL_MAX: '12',
    DB_API_REPLICAS: '3',
    DB_WORKER_REPLICAS: '3',
    WORKER_DB_POOL_MAX: '6',
    DB_REPORT_REPLICAS: '1',
  };
  expect(poolBudget(env)).toMatchObject({ max: 6, planned: 62 });
  expect(() => poolBudget({ ...env, DB_CONNECTION_CAPACITY: '71' })).toThrow(
    'capacity'.toUpperCase(),
  );
  expect(() => poolBudget({ ...env, DB_REPORT_REPLICAS: '0' })).toThrow(
    'No replicas',
  );
});
