import { poolBudget } from './pool-budget';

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
