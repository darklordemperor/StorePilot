import { Module } from '@nestjs/common';
import { InventoryModule } from '../inventory/inventory.module';
import { StatisticsModule } from '../statistics/statistics.module';
import { SalesOrdersController } from './sales-orders.controller';
import { SalesOrdersService } from './sales-orders.service';

@Module({
  imports: [InventoryModule, StatisticsModule],
  controllers: [SalesOrdersController],
  providers: [SalesOrdersService],
  exports: [SalesOrdersService],
})
export class SalesOrdersModule {}
