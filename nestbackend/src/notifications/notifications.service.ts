import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import { JobQueueService } from '../common/scale/job-queue.service';
import { Role } from '../generated/prisma/enums';
import { PrismaService } from '../prisma/prisma.service';
import { StatisticsService } from '../statistics/statistics.service';
import { WebhooksService } from '../webhooks/webhooks.service';
import { buildDigestEmail } from './digest-email';
import type { UpdateDailyDigestConfigDto } from './dto/update-daily-digest-config.dto';
import { type EmailMessage, resolveSmtpConfig, sendEmail } from './smtp-client';

const DAILY_DIGEST_JOB = 'daily-digest.run';
const SEND_EMAIL_JOB = 'email.send';

@Injectable()
export class NotificationsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(NotificationsService.name);
  private schedulerTimer: ReturnType<typeof setInterval> | null = null;

  constructor(
    private readonly statisticsService: StatisticsService,
    private readonly webhooksService: WebhooksService,
    @Optional() private readonly prisma?: PrismaService,
    @Optional() private readonly jobQueue?: JobQueueService,
  ) {}

  onModuleInit() {
    this.jobQueue?.register(DAILY_DIGEST_JOB, async () => {
      await this.runScheduledDigest();
    });
    this.jobQueue?.register<EmailMessage>(SEND_EMAIL_JOB, async (message) => {
      const config = resolveSmtpConfig();
      if (!config) throw new Error('SMTP_HOST is not set');
      await sendEmail(config, message);
    });
    const intervalMs = Number(process.env.DAILY_DIGEST_INTERVAL_MS);
    if (
      process.env.NODE_ENV === 'test' ||
      !Number.isFinite(intervalMs) ||
      intervalMs < 60_000
    ) {
      return;
    }
    this.schedulerTimer = setInterval(() => {
      void this.enqueueScheduledDigest(intervalMs).catch((err: unknown) => {
        this.logger.warn(
          `Scheduling the daily digest failed: ${err instanceof Error ? err.message : String(err)}`,
        );
      });
    }, intervalMs);
    this.schedulerTimer.unref?.();
  }

  onModuleDestroy() {
    if (this.schedulerTimer) {
      clearInterval(this.schedulerTimer);
      this.schedulerTimer = null;
    }
  }

  /** Every process runs this timer; the key keeps one digest run per interval. */
  async enqueueScheduledDigest(intervalMs: number) {
    const period = Math.floor(Date.now() / intervalMs);
    await this.jobQueue?.enqueue(
      DAILY_DIGEST_JOB,
      {},
      {
        dedupeKey: `${DAILY_DIGEST_JOB}:${period}`,
        // A retry could resend the digest to stores that already received it.
        maxAttempts: 1,
      },
    );
  }

  async runScheduledDigest() {
    if (!this.prisma?.store?.findMany) {
      return { dispatchedStores: 0 };
    }
    const configured =
      'dailyDigestConfig' in this.prisma &&
      this.prisma.dailyDigestConfig?.findMany
        ? await this.prisma.dailyDigestConfig.findMany({
            where: { enabled: true },
            select: { storeId: true, intervalHours: true, lastSentAt: true },
          })
        : [];
    if (configured.length > 0) {
      const now = Date.now();
      let dispatched = 0;
      for (const cfg of configured) {
        const dueAt = cfg.lastSentAt
          ? cfg.lastSentAt.getTime() + cfg.intervalHours * 3_600_000
          : 0;
        if (now >= dueAt) {
          await this.sendDailyDigest(cfg.storeId);
          dispatched += 1;
        }
      }
      return { dispatchedStores: dispatched };
    }
    const stores = await this.prisma.store.findMany({ select: { id: true } });
    for (const store of stores) {
      await this.sendDailyDigest(store.id);
    }
    return { dispatchedStores: stores.length };
  }

  async getDigestConfig(storeId?: string) {
    if (!storeId || !this.prisma?.dailyDigestConfig?.findUnique) {
      return {
        storeId: storeId ?? null,
        enabled: false,
        intervalHours: 24,
        lastSentAt: null,
      };
    }
    const existing = await this.prisma.dailyDigestConfig.findUnique({
      where: { storeId },
    });
    return (
      existing ?? {
        storeId,
        enabled: false,
        intervalHours: 24,
        lastSentAt: null,
      }
    );
  }

  updateDigestConfig(dto: UpdateDailyDigestConfigDto) {
    if (!this.prisma?.dailyDigestConfig?.upsert) {
      return {
        storeId: dto.storeId,
        enabled: dto.enabled,
        intervalHours: dto.intervalHours,
        lastSentAt: null,
      };
    }
    return this.prisma.dailyDigestConfig.upsert({
      where: { storeId: dto.storeId },
      create: {
        storeId: dto.storeId,
        enabled: dto.enabled,
        intervalHours: dto.intervalHours,
      },
      update: {
        enabled: dto.enabled,
        intervalHours: dto.intervalHours,
      },
    });
  }

  listDigestLogs(storeId?: string) {
    if (!this.prisma?.dailyDigestLog?.findMany) {
      return [];
    }
    return this.prisma.dailyDigestLog.findMany({
      where: storeId ? { storeId } : undefined,
      orderBy: { createdAt: 'desc' },
      take: 20,
    });
  }

  async buildDailyDigest(storeId?: string) {
    const [summary, alerts] = await Promise.all([
      this.statisticsService.executiveSummary(storeId),
      this.statisticsService.operationalAlerts(storeId),
    ]);
    return {
      generatedAt: new Date().toISOString(),
      storeId: storeId ?? null,
      summary,
      alerts: {
        total: alerts.total,
        lowStockCount: alerts.lowStockCount,
        pendingTransfers: alerts.pendingTransfers,
        pendingStockCounts: alerts.pendingStockCounts,
        cashVarianceShifts: alerts.cashVarianceShifts,
      },
    };
  }

  /** Queued on its own, so a mail server outage is retried without a second webhook. */
  private async queueDigestEmail(
    storeId: string,
    digest: Awaited<ReturnType<NotificationsService['buildDailyDigest']>>,
  ) {
    if (!resolveSmtpConfig() || !this.prisma || !this.jobQueue) return false;
    const store = await this.prisma.store.findUnique({
      where: { id: storeId },
      select: {
        name: true,
        currency: true,
        timezone: true,
        // Only owners can see the digest in the dashboard.
        users: {
          where: { role: Role.OWNER, isBanned: false },
          select: { email: true },
        },
      },
    });
    if (!store?.users.length) return false;
    const message = buildDigestEmail(
      store.users.map(({ email }) => email),
      { ...digest, storeName: store.name, ...store },
    );
    await this.jobQueue.enqueue(
      SEND_EMAIL_JOB,
      { ...message },
      { name: `digest-email:${storeId}`, maxAttempts: 5, backoffMs: 60_000 },
    );
    return true;
  }

  async sendDailyDigest(storeId?: string) {
    const digest = await this.buildDailyDigest(storeId);
    this.logger.log(
      JSON.stringify({
        event: 'DAILY_DIGEST_SENT',
        storeId: digest.storeId,
        netSales: digest.summary.netSales,
        netProfit: digest.summary.netProfit,
        alertTotal: digest.alerts.total,
      }),
    );
    const deliveries = storeId
      ? await this.webhooksService.dispatch(storeId, 'DAILY_DIGEST', digest)
      : [];
    const emailed = storeId
      ? await this.queueDigestEmail(storeId, digest)
      : false;
    const transport = emailed ? 'smtp' : 'log+webhook';
    if (this.prisma?.dailyDigestLog?.create) {
      await this.prisma.dailyDigestLog.create({
        data: {
          storeId: storeId ?? null,
          transport,
          webhookDeliveries: deliveries.length,
          netSales: digest.summary.netSales,
          netProfit: digest.summary.netProfit,
          alertTotal: digest.alerts.total,
          status: 'SENT',
        },
      });
    }
    if (storeId && this.prisma?.dailyDigestConfig?.updateMany) {
      await this.prisma.dailyDigestConfig.updateMany({
        where: { storeId },
        data: { lastSentAt: new Date() },
      });
    }
    return {
      sent: true,
      transport,
      webhookDeliveries: deliveries.length,
      digest,
    };
  }
}
