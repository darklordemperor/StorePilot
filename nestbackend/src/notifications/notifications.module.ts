import { Module } from '@nestjs/common';
import { StatisticsModule } from '../statistics/statistics.module';
import { WebhooksModule } from '../webhooks/webhooks.module';
import { NotificationsController } from './notifications.controller';
import { NotificationsService } from './notifications.service';

@Module({
  imports: [StatisticsModule, WebhooksModule],
  controllers: [NotificationsController],
  providers: [NotificationsService],
  exports: [NotificationsService],
})
export class NotificationsModule {}
