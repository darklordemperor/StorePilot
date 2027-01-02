import {
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { pruneSessions } from '../../auth/session-maintenance';
import { PrismaService } from '../../prisma/prisma.service';
import { JobQueueService } from './job-queue.service';

const PRUNE_JOB = 'history.prune';
const DAY_MS = 24 * 60 * 60 * 1000;
const CHECK_INTERVAL_MS = 60 * 60 * 1000;
const DEFAULT_DAYS = 90;

/** Zero keeps everything. */
export function historyRetentionDays(
  value = process.env.HISTORY_RETENTION_DAYS,
): number {
  const days = value?.trim() ? Number(value) : DEFAULT_DAYS;
  return Number.isInteger(days) && days >= 0 ? days : DEFAULT_DAYS;
}

/** Deletes old webhook deliveries and digest logs once a day. */
@Injectable()
export class HistoryRetentionService
  implements OnModuleInit, OnApplicationBootstrap, OnModuleDestroy
{
  private readonly logger = new Logger(HistoryRetentionService.name);
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly jobQueue: JobQueueService,
  ) {}

  onModuleInit() {
    this.jobQueue.register(PRUNE_JOB, async () => {
      await this.prune();
      if (historyRetentionDays()) await pruneSessions(this.prisma);
    });
  }

  onApplicationBootstrap() {
    if (process.env.NODE_ENV === 'test' || !historyRetentionDays()) return;
    this.timer = setInterval(() => void this.schedule(), CHECK_INTERVAL_MS);
    this.timer.unref?.();
    void this.schedule();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** Every process asks for it; the key keeps one run per day. */
  async schedule() {
    try {
      await this.jobQueue.enqueue(
        PRUNE_JOB,
        {},
        { dedupeKey: `${PRUNE_JOB}:${new Date().toISOString().slice(0, 10)}` },
      );
    } catch (error) {
      this.logger.warn(
        `Scheduling the history cleanup failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  async prune(now = Date.now()) {
    const days = historyRetentionDays();
    if (!days) return { webhookDeliveries: 0, digestLogs: 0 };
    const where = { createdAt: { lt: new Date(now - days * DAY_MS) } };
    const [deliveries, logs] = await Promise.all([
      this.prisma.webhookDelivery.deleteMany({ where }),
      this.prisma.dailyDigestLog.deleteMany({ where }),
    ]);
    if (deliveries.count || logs.count) {
      this.logger.log(
        `Deleted ${deliveries.count} webhook deliveries and ${logs.count} digest logs older than ${days} days`,
      );
    }
    return { webhookDeliveries: deliveries.count, digestLogs: logs.count };
  }
}
