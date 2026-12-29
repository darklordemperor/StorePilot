import { businessQuery, anomalous } from '../metrics/business';
import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { Pool } from 'pg';
import { ObservedPg, databaseStats, statements } from './observed-pg';
import { PrismaClient } from '../generated/prisma/client';
import { retryTransaction } from './transaction-retry';

@Injectable()
export class PrismaService
  extends PrismaClient
  implements OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(PrismaService.name);

  readonly driver: ObservedPg;
  private readonly pool: Pool;
  readonly poolLimit: number;
  private businessTimer?: NodeJS.Timeout;
  private businessRunning = false;
  business: Record<string, number> = {};
  private async refreshBusiness() {
    if (this.businessRunning) return;
    this.businessRunning = true;
    try {
      const rows = await this.$transaction(
        async (tx) => {
          await tx.$executeRawUnsafe("SET LOCAL statement_timeout = '12s'");
          return tx.$queryRawUnsafe<Array<Record<string, number>>>(
            businessQuery,
          );
        },
        { timeout: 15000 },
      );
      const [r] = rows;
      this.business = {
        ...r,
        anomaly: Number(
          anomalous(r.sales_hour, r.expected_hour, r.history_weeks),
        ),
        up: 1,
        updated_seconds: Date.now() / 1000,
      };
    } catch {
      this.business = { up: 0 };
      this.logger.warn('Business snapshot unavailable');
    } finally {
      this.businessRunning = false;
    }
  }
  async probeDatabase(): Promise<void> {
    const config = { text: 'SELECT 1', query_timeout: 1000 };
    await this.pool.query(config);
  }

  async snapshot() {
    const pool = this.pool;
    const values: Record<string, number> = {
      pool_limit: this.poolLimit,
      pool_connections: pool.totalCount,
      pool_idle: pool.idleCount,
      pool_waiting: pool.waitingCount,
      up: 0,
      statements_up: 0,
    };
    if (pool.totalCount >= this.poolLimit && !pool.idleCount) return values;
    try {
      const select = (text: string) => {
        const config = { text, query_timeout: 1000 };
        return pool.query<
          Record<string, number> & { has_statements?: boolean }
        >(config);
      };
      const {
        rows: [{ has_statements, ...stats }],
      } = await select(databaseStats);
      Object.assign(values, stats, { up: 1 });
      if (has_statements) {
        const result = await select(statements);
        Object.assign(values, result.rows[0], { statements_up: 1 });
      }
    } catch {
      /* Scrape remains available during database outages. */
    }
    return values;
  }

  constructor() {
    const connectionString = process.env.DATABASE_URL;

    if (!connectionString) {
      throw new Error('DATABASE_URL is required');
    }

    const max = Math.max(2, Number(process.env.DB_POOL_MAX) || 15);
    const idleTimeoutMillis = Number(process.env.DB_POOL_IDLE_MS) || 30_000;
    const connectionTimeoutMillis =
      Number(process.env.DB_POOL_CONNECT_TIMEOUT_MS) || 5_000;

    const pool = new Pool({
      connectionString,
      // The Prisma adapter binds UTC wall times without an offset. PostgreSQL
      // must interpret them as UTC even when the server runs in a store zone.
      options: '-c timezone=UTC',
      max,
      idleTimeoutMillis,
      connectionTimeoutMillis,
    });
    const driver = new ObservedPg(pool, { disposeExternalPool: true });
    super({ adapter: driver });
    this.pool = pool;
    this.poolLimit = max;
    this.driver = driver;

    // Callers must keep outside effects, such as HTTP calls, out of the callback:
    // it runs again when PostgreSQL rolls it back because of a deadlock.
    const runTransaction = this.$transaction.bind(this) as (
      ...args: unknown[]
    ) => Promise<unknown>;
    this.$transaction = ((...args: unknown[]) =>
      typeof args[0] === 'function'
        ? retryTransaction(
            () => runTransaction(...args),
            (attempt) =>
              this.logger.warn(
                `Transaction conflict, retrying (attempt ${attempt})`,
              ),
          )
        : runTransaction(...args)) as typeof this.$transaction;
  }

  async onModuleInit() {
    await this.$connect();
    if (process.env.OBS_BUSINESS_ENABLED === 'true') {
      void this.refreshBusiness();
      this.businessTimer = setInterval(
        () => void this.refreshBusiness(),
        300000,
      );
      this.businessTimer.unref();
    }
    this.logger.log(
      `PostgreSQL pool connected (max=${Number(process.env.DB_POOL_MAX) || 15})`,
    );
  }

  async onModuleDestroy() {
    clearInterval(this.businessTimer);
    await this.$disconnect();
  }
}
