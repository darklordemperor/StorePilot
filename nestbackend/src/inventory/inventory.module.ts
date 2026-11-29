import { Module } from '@nestjs/common';
import { InventoryDomainService } from './inventory-domain.service';
import { InventoryController } from './inventory.controller';
import { InventoryService } from './inventory.service';

@Module({
  controllers: [InventoryController],
  providers: [InventoryService, InventoryDomainService],
  exports: [InventoryService, InventoryDomainService],
})
export class InventoryModule {}
