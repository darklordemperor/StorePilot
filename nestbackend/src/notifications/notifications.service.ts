import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { StatisticsService } from '../statistics/statistics.service';
import { WebhooksService } from '../webhooks/webhooks.service';

@Injectable()
export class NotificationsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(NotificationsService.name);
  private schedulerTimer: ReturnType<typeof setInterval> | null = null;

  constructor(
    private readonly statisticsService: StatisticsService,
    private readonly webhooksService: WebhooksService,
    @Optional() private readonly prisma?: PrismaService,
  ) {}

  onModuleInit() {
    const intervalMs = Number(process.env.DAILY_DIGEST_INTERVAL_MS);
    if (
      process.env.NODE_ENV === 'test' ||
      !Number.isFinite(intervalMs) ||
      intervalMs < 60_000
    ) {
      return;
    }
    this.schedulerTimer = setInterval(() => {
      void this.runScheduledDigest().catch((err: unknown) => {
        this.logger.warn(
          `Scheduled daily digest failed: ${err instanceof Error ? err.message : String(err)}`,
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

  async runScheduledDigest() {
    if (!this.prisma?.store?.findMany) {
      return { dispatchedStores: 0 };
    }
    const stores = await this.prisma.store.findMany({ select: { id: true } });
    for (const store of stores) {
      await this.sendDailyDigest(store.id);
    }
    return { dispatchedStores: stores.length };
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
    return {
      sent: true,
      transport: process.env.SMTP_HOST ? 'smtp' : 'log+webhook',
      webhookDeliveries: deliveries.length,
      digest,
    };
  }
}
