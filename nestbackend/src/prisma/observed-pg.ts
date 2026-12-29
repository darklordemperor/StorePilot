import { PrismaPg } from '@prisma/adapter-pg';
import { Histogram, Registry, Counter } from 'prom-client';
import { dependency } from '../metrics/tracing';

type Adapter = Awaited<ReturnType<PrismaPg['connect']>>;
type Queries = Pick<Adapter, 'queryRaw' | 'executeRaw'>;
export class ObservedPg extends PrismaPg {
  readonly registry = new Registry();
  private readonly latency = new Histogram({
    name: 'storepilot_db_query_seconds',
    help: 'Prisma driver time including pool waits',
    labelNames: ['operation', 'result'],
    buckets: [0.001, 0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 5],
    registers: [this.registry],
  });
  private readonly slow = new Counter({
    name: 'storepilot_db_slow_queries_total',
    help: 'Driver queries taking at least 250 ms',
    registers: [this.registry],
  });
  private observe(target: Queries) {
    const run = async <T>(sql: string, exec: () => Promise<T>) => {
      const operation =
        /^\s*(SELECT|INSERT|UPDATE|DELETE|WITH|BEGIN|COMMIT|ROLLBACK)\b/i
          .exec(sql)?.[1]
          .toUpperCase() ?? 'OTHER';
      const stop = this.latency.startTimer({ operation });
      let result = 'ok';
      try {
        return await dependency('postgresql', operation, exec);
      } catch (error) {
        result = 'error';
        throw error;
      } finally {
        if (stop({ result }) >= 0.25) this.slow.inc();
      }
    };
    const query = target.queryRaw.bind(target) as Queries['queryRaw'];
    const execute = target.executeRaw.bind(target) as Queries['executeRaw'];
    target.queryRaw = (q) => run(q.sql, () => query(q));
    target.executeRaw = (q) => run(q.sql, () => execute(q));
  }
  override async connect(): Promise<Adapter> {
    const adapter = await super.connect();
    this.observe(adapter);
    const begin = adapter.startTransaction.bind(
      adapter,
    ) as Adapter['startTransaction'];
    adapter.startTransaction = async (...args) => {
      const transaction = await begin(...args);
      this.observe(transaction);
      return transaction;
    };
    return adapter;
  }
}

// Never select SQL text, database names, roles or connection details.
export const databaseStats = `
 SELECT pg_database_size(current_database())::float8 AS database_bytes,
 deadlocks::float8, pg_wal_lsn_diff(pg_current_wal_lsn(),'0/0')::float8 AS wal_position_bytes,
 (SELECT count(*) FROM pg_locks WHERE NOT granted AND database=d.datid)::float8 AS waiting_locks,
 (SELECT coalesce(sum(idx_scan),0) FROM pg_stat_user_indexes)::float8 AS index_scans,
 (SELECT coalesce(sum(seq_scan),0) FROM pg_stat_user_tables)::float8 AS sequential_scans,
 to_regclass('public.pg_stat_statements') IS NOT NULL AS has_statements
 FROM pg_stat_database d WHERE datname=current_database()`;
export const statements = `
 SELECT coalesce(sum(calls),0)::float8 AS statement_calls,
 coalesce(sum(total_exec_time),0)::float8/1000 AS statement_seconds,
 coalesce(max(mean_exec_time),0)::float8/1000 AS slowest_mean_seconds
 FROM public.pg_stat_statements WHERE dbid=(SELECT oid FROM pg_database WHERE datname=current_database())`;
