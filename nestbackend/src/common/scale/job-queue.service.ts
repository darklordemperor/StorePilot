import {
  Injectable,
  ServiceUnavailableException,
  Logger,
  OnApplicationBootstrap,
  OnModuleDestroy,
} from '@nestjs/common';
import type { Prisma } from '../../generated/prisma/client';
import { BackgroundJobStatus } from '../../generated/prisma/enums';
import { PrismaService } from '../../prisma/prisma.service';

export interface EnqueueOptions {
  /** Label shown in the dead-letter list. Defaults to the job type. */
  name?: string;
  maxAttempts?: number;
  backoffMs?: number;
  /** A second job with the same key is ignored while the first is retained. */
  dedupeKey?: string;
}

export interface DeadLetterEntry {
  id: string;
  name: string;
  error: string;
  attempts: number;
  failedAt: string;
}

export type JobHandler<T> = (payload: T, attempt: number) => Promise<void>;

interface ClaimedJob {
  lease?: string;
  priority?: number;
  id: string;
  type: string;
  name: string;
  payload: unknown;
  attempts: number;
  maxAttempts: number;
  backoffMs: number;
}

/** A running job not renewed for this long belongs to a process that died. */
const LEASE_MS = 60_000;
const RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
const PRUNE_INTERVAL_MS = 60 * 60 * 1000;

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * PostgreSQL-backed job queue. Any process can enqueue; processes with job
 * processing enabled compete for jobs, so the API and workers can run together.
 * Delivery is at-least-once: a job interrupted by a crash runs again.
 */
@Injectable()
export class JobQueueService
  implements OnApplicationBootstrap, OnModuleDestroy
{
  private readonly logger = new Logger(JobQueueService.name);
  private readonly handlers = new Map<string, JobHandler<unknown>>();
  private bulk = 0;
  private readonly atomic = new Map<
    string,
    (tx: Prisma.TransactionClient, payload: unknown) => Promise<void>
  >();
  registerTransactional<T>(
    type: string,
    handler: (tx: Prisma.TransactionClient, payload: T) => Promise<void>,
  ) {
    this.atomic.set(type, handler);
  }
  private readonly running = new Set<Promise<void>>();
  private readonly concurrency = Math.max(
    1,
    Number(process.env.JOB_QUEUE_CONCURRENCY) || 4,
  );
  private readonly pollMs = Math.max(
    100,
    Number(process.env.JOB_QUEUE_POLL_MS) || 1_000,
  );
  private readonly processingEnabled = process.env.JOB_PROCESSING_ENABLED
    ? process.env.JOB_PROCESSING_ENABLED === 'true'
    : process.env.NODE_ENV !== 'test';
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private currentPoll: Promise<void> | null = null;
  private pollAgain = false;
  private pollFailing = false;
  private lastPrunedAt = 0;

  constructor(private readonly prisma: PrismaService) {}

  onApplicationBootstrap(): void {
    if (!this.processingEnabled) return;
    this.logger.log(
      `Processing background jobs (concurrency=${this.concurrency})`,
    );
    this.pollTimer = setInterval(() => this.poll(), this.pollMs);
    this.pollTimer.unref?.();
    this.poll();
  }

  async onModuleDestroy(): Promise<void> {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
    await this.currentPoll;
    await Promise.all(this.running);
  }

  register<T>(type: string, handler: JobHandler<T>): void {
    this.handlers.set(type, handler);
  }

  /**
   * Stores a job and returns false when its `dedupeKey` was already used. Pass
   * `tx` to save the job only if the caller's transaction commits.
   */
  async enqueue(
    type: string,
    payload: Record<string, unknown>,
    options: EnqueueOptions = {},
    tx?: Prisma.TransactionClient,
  ): Promise<boolean> {
    const priority = type.startsWith('export.')
      ? 0
      : /^(webhook|finance|inventory|stock)\./.test(type)
        ? 2
        : 1;
    if (priority === 0) {
      if (!tx)
        return this.prisma.$transaction((client) =>
          this.enqueue(type, payload, options, client),
        );
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(8415306)`;
      const depth = await tx.backgroundJob.count({
        where: { priority: 0, status: { in: ['RUNNING', 'PENDING'] } },
      });
      if (depth >= (Number(process.env.JOB_EXPORT_LIMIT) || 10000))
        throw new ServiceUnavailableException('Export queue full');
    }
    const { count } = await (tx ?? this.prisma).backgroundJob.createMany({
      data: [
        {
          type,
          priority,
          name: options.name ?? type,
          // Store exactly what JSON.stringify would send (Decimal, Date, undefined).
          payload: JSON.parse(JSON.stringify(payload)) as Prisma.InputJsonValue,
          maxAttempts: Math.max(1, options.maxAttempts ?? 3),
          backoffMs: Math.max(50, options.backoffMs ?? 500),
          dedupeKey: options.dedupeKey,
          runAt: new Date(),
        },
      ],
      skipDuplicates: true,
    });
    // A job in an open transaction is not visible yet; the timer picks it up.
    if (!tx) this.poll();
    return count > 0;
  }

  async attemptStats() {
    const [counts] = await this.prisma.$queryRaw<
      Record<string, number>[]
    >`SELECT
 count(*) FILTER (WHERE attempt>1)::int AS retries,
 count(*) FILTER (WHERE outcome IN ('PENDING','ABANDONED','DEAD'))::int AS failures,
 coalesce(avg(extract(epoch from ("finishedAt"-"startedAt"))),0)::float8 AS duration_seconds
 FROM "JobAttempt" WHERE "startedAt">now()-interval '1 hour'`;
    return counts;
  }
  /** Queue-wide counts. `completed` covers the 7-day retention window. */
  async stats() {
    const now = new Date();
    const [groups, due] = await Promise.all([
      this.prisma.backgroundJob.groupBy({
        by: ['status'],
        _count: { _all: true },
      }),
      this.prisma.backgroundJob.aggregate({
        where: { status: BackgroundJobStatus.PENDING, runAt: { lte: now } },
        _min: { runAt: true },
      }),
    ]);
    const oldestDue = due._min.runAt ?? now;
    const count = (status: BackgroundJobStatus) =>
      groups.find((group) => group.status === status)?._count._all ?? 0;
    const dead = count(BackgroundJobStatus.DEAD);
    return {
      queued: count(BackgroundJobStatus.PENDING),
      active: count(BackgroundJobStatus.RUNNING),
      completed: count(BackgroundJobStatus.COMPLETED),
      failed: dead,
      deadLetters: dead,
      /** How long the oldest job that is due has waited. */
      waitingSeconds: Math.round((now.getTime() - oldestDue.getTime()) / 1000),
      concurrency: this.concurrency,
    };
  }

  async getDeadLetters(): Promise<DeadLetterEntry[]> {
    const jobs = await this.prisma.backgroundJob.findMany({
      where: { status: BackgroundJobStatus.DEAD },
      orderBy: { finishedAt: 'desc' },
      take: 100,
    });
    return jobs.map((job) => ({
      id: job.id,
      name: job.name,
      error: job.lastError ?? '',
      attempts: job.attempts,
      failedAt: (job.finishedAt ?? job.createdAt).toISOString(),
    }));
  }

  async retryDeadLetter(id: string): Promise<boolean> {
    const { count } = await this.prisma.backgroundJob.updateMany({
      where: { id, status: BackgroundJobStatus.DEAD },
      data: {
        status: BackgroundJobStatus.PENDING,
        attempts: 0,
        runAt: new Date(),
        lockedAt: null,
        finishedAt: null,
        lastError: null,
      },
    });
    this.poll();
    return count > 0;
  }

  async clearDeadLetters(): Promise<number> {
    const { count } = await this.prisma.backgroundJob.deleteMany({
      where: { status: BackgroundJobStatus.DEAD },
    });
    return count;
  }

  private poll(): void {
    if (!this.pollTimer) return;
    if (this.currentPoll) {
      this.pollAgain = true;
      return;
    }
    this.currentPoll = this.claimAndRun().finally(() => {
      this.currentPoll = null;
      if (this.pollAgain) {
        this.pollAgain = false;
        this.poll();
      }
    });
  }

  private async claimAndRun(): Promise<void> {
    try {
      await this.pruneCompleted();
      const free = this.concurrency - this.running.size;
      if (free <= 0) return;
      const jobs = await this.claim(free, false);
      const bulkSlots = Math.min(
        free - jobs.length,
        Math.max(1, this.concurrency - 1) - this.bulk,
      );
      if (bulkSlots > 0) jobs.push(...(await this.claim(bulkSlots, true)));
      for (const job of jobs) {
        if (job.priority === 0) this.bulk++;
        const execution = this.execute(job).finally(() => {
          if (job.priority === 0) this.bulk--;
          this.running.delete(execution);
          this.poll();
        });
        this.running.add(execution);
      }
      this.pollFailing = false;
    } catch (error) {
      // Log an outage once instead of on every poll.
      if (!this.pollFailing) {
        this.logger.warn(`Job queue poll failed: ${errorMessage(error)}`);
      }
      this.pollFailing = true;
    }
  }

  private claim(limit: number, bulk: boolean): Promise<ClaimedJob[]> {
    const now = new Date();
    const staleBefore = new Date(now.getTime() - LEASE_MS);
    return this.prisma.$queryRaw<ClaimedJob[]>`
      UPDATE "BackgroundJob"
      SET "status" = 'RUNNING', lease=gen_random_uuid()::text,
          "attempts" = "attempts" + 1,
          "lockedAt" = ${now.toISOString()}::timestamptz
      WHERE "id" IN (
        SELECT "id" FROM "BackgroundJob"
        WHERE (priority=0)=${bulk} AND (("status" = 'PENDING' AND "runAt" <= ${now.toISOString()}::timestamptz)
           OR ("status" = 'RUNNING' AND "lockedAt" < ${staleBefore.toISOString()}::timestamptz))
        ORDER BY priority DESC,"runAt"
        LIMIT ${limit}
        FOR UPDATE SKIP LOCKED
      )
      RETURNING priority,lease,"id", "type", "name", "payload", "attempts", "maxAttempts", "backoffMs"
    `;
  }

  private async execute(job: ClaimedJob): Promise<void> {
    const renewal = setInterval(() => {
      this.updateOwned(job, { lockedAt: new Date() }).catch(() => undefined);
    }, LEASE_MS / 3);
    renewal.unref?.();
    try {
      const failure = await this.runHandler(job);
      if (failure === null) {
        await this.updateOwned(job, {
          status: BackgroundJobStatus.COMPLETED,
          finishedAt: new Date(),
          lastError: null,
        });
      } else if (job.attempts < job.maxAttempts) {
        await this.updateOwned(job, {
          status: BackgroundJobStatus.PENDING,
          runAt: new Date(
            Date.now() +
              Math.min(60000, job.backoffMs * 2 ** (job.attempts - 1)) *
                (0.8 + Math.random() * 0.4),
          ),
          lockedAt: null,
          lastError: failure,
        });
      } else {
        await this.updateOwned(job, {
          status: BackgroundJobStatus.DEAD,
          finishedAt: new Date(),
          lastError: failure,
        });
        this.logger.warn(
          `Job "${job.name}" moved to DLQ after ${job.attempts} attempt(s): ${failure}`,
        );
      }
    } catch (error) {
      // The lease expires and another poll picks the job up again.
      this.logger.warn(
        `Could not record the result of job "${job.name}": ${errorMessage(error)}`,
      );
    } finally {
      clearInterval(renewal);
    }
  }

  /** Runs the job and returns its error message, or null on success. */
  private async runHandler(job: ClaimedJob): Promise<string | null> {
    if (job.attempts > job.maxAttempts) {
      return 'The process stopped before the last attempt finished';
    }
    const handler = this.handlers.get(job.type);
    const atomic = this.atomic.get(job.type);
    if (!handler && !atomic)
      return `No handler registered for job type "${job.type}"`;
    try {
      if (atomic) {
        await this.prisma.$transaction(async (tx) => {
          const claim = await tx.jobEffect.createMany({
            data: [{ jobId: job.id }],
            skipDuplicates: true,
          });
          if (claim.count) await atomic(tx, job.payload);
        });
      } else if (handler) await handler(job.payload, job.attempts);
      return null;
    } catch (error) {
      return errorMessage(error).slice(0, 300);
    }
  }

  /** Updates a job only while this claim still owns it. */
  private updateOwned(
    job: ClaimedJob,
    data: Prisma.BackgroundJobUpdateManyMutationInput,
  ) {
    return this.prisma.backgroundJob.updateMany({
      where: {
        id: job.id,
        status: BackgroundJobStatus.RUNNING,
        attempts: job.attempts,
        ...(job.lease ? { lease: job.lease } : {}),
      },
      data,
    });
  }

  private async pruneCompleted(): Promise<void> {
    if (Date.now() - this.lastPrunedAt < PRUNE_INTERVAL_MS) return;
    this.lastPrunedAt = Date.now();
    await this.prisma.backgroundJob.deleteMany({
      where: {
        status: BackgroundJobStatus.COMPLETED,
        finishedAt: { lt: new Date(Date.now() - RETENTION_MS) },
      },
    });
  }
}
