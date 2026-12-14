import { Module } from '@nestjs/common';
import { InventoryModule } from '../inventory/inventory.module';
import { StatisticsModule } from '../statistics/statistics.module';
import { WebhooksModule } from '../webhooks/webhooks.module';
import { PublicReceiptsController } from './public-receipts.controller';
import { SalesOrdersController } from './sales-orders.controller';
import { SalesOrdersService } from './sales-orders.service';

@Module({
  imports: [InventoryModule, StatisticsModule, WebhooksModule],
  controllers: [SalesOrdersController, PublicReceiptsController],
  providers: [SalesOrdersService],
  exports: [SalesOrdersService],
})
export class SalesOrdersModule {}
