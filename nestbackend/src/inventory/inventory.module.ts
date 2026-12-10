import { Module } from '@nestjs/common';
import { WebhooksModule } from '../webhooks/webhooks.module';
import { InventoryDomainService } from './inventory-domain.service';
import { InventoryController } from './inventory.controller';
import { InventoryService } from './inventory.service';

@Module({
  imports: [WebhooksModule],
  controllers: [InventoryController],
  providers: [InventoryService, InventoryDomainService],
  exports: [InventoryService, InventoryDomainService],
})
export class InventoryModule {}
