import { Injectable, Logger } from '@nestjs/common';
import { StatisticsService } from '../statistics/statistics.service';
import { WebhooksService } from '../webhooks/webhooks.service';

@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);

  constructor(
    private readonly statisticsService: StatisticsService,
    private readonly webhooksService: WebhooksService,
  ) {}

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
