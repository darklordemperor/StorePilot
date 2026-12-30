import { Pool, type PoolClient, type PoolConfig } from 'pg';
import { Histogram } from 'prom-client';

export function poolBudget(env: NodeJS.ProcessEnv) {
  const read = (name: string, fallback: number, min = 1) => {
    const n = Number(env[name] ?? fallback);
    if (!Number.isInteger(n) || n < min || n > 2147483647)
      throw new Error('Invalid ' + name);
    return n;
  };
  const role = env.DB_POOL_ROLE ?? 'api';
  const api = read('DB_POOL_MAX', 15, 2);
  const sizes = {
    api,
    reporting: read('REPORT_DB_POOL_MAX', 6, 2),
    worker: read('WORKER_DB_POOL_MAX', 10, 2),
    scheduled: read('SCHEDULED_DB_POOL_MAX', 2, 2),
  };
  const replicas = {
    reporting: read('DB_REPORT_REPLICAS', 0, 0),
    api: read('DB_API_REPLICAS', 1, 0),
    worker: read('DB_WORKER_REPLICAS', 1, 0),
    scheduled: read('DB_SCHEDULED_REPLICAS', 1, 0),
  };
  if (
    role !== 'api' &&
    role !== 'worker' &&
    role !== 'reporting' &&
    role !== 'scheduled'
  )
    throw new Error('Invalid DB_POOL_ROLE');
  if (!replicas[role]) throw new Error('No replicas budgeted for ' + role);
  const reserve = read('DB_RESERVED_CONNECTIONS', 10);
  const capacity = read('DB_CONNECTION_CAPACITY', 100);
  const planned =
    sizes.api * replicas.api +
    sizes.reporting * replicas.reporting +
    sizes.worker * replicas.worker +
    sizes.scheduled * replicas.scheduled;
  if (planned + reserve > capacity)
    throw new Error('Declared pool demand exceeds DB_CONNECTION_CAPACITY');
  return {
    role,
    max: sizes[role],
    reserve,
    capacity,
    planned,
    idleTimeoutMillis: read('DB_POOL_IDLE_MS', 30000),
    connectionTimeoutMillis: read('DB_POOL_CONNECT_TIMEOUT_MS', 5000),
    statementTimeout: read('DB_STATEMENT_TIMEOUT_MS', 30000),
  };
}

type ConnectCallback = Parameters<Pool['connect']>[0];

// pg.query uses the callback overload. Prisma transactions use the promise form.
export class TimedPool extends Pool {
  readonly waits = new Histogram({
    name: 'storepilot_db_pool_wait_seconds',
    help: 'Connection acquisition including setup',
    labelNames: ['result'],
    buckets: [0.001, 0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2, 5],
    registers: [],
  });
  constructor(config: PoolConfig) {
    super(config);
  }
  override connect(): Promise<PoolClient>;
  override connect(callback: ConnectCallback): void;
  override connect(callback?: ConnectCallback): Promise<PoolClient> | void {
    const stop = this.waits.startTimer();
    if (callback)
      return super.connect((error, client, release) => {
        stop({ result: error ? 'error' : 'ok' });
        callback(error, client, release);
      });
    return super.connect().then(
      (client) => {
        stop({ result: 'ok' });
        return client;
      },
      (error: unknown) => {
        stop({ result: 'error' });
        throw error;
      },
    );
  }
}
