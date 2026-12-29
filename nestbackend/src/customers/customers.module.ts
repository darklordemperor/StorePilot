import { Module } from '@nestjs/common';
import { CustomersController } from './customers.controller';
import { CustomersService } from './customers.service';
import { CrmController } from './crm/crm.controller';
import { CrmService } from './crm/crm.service';

@Module({
  controllers: [CustomersController, CrmController],
  providers: [CustomersService, CrmService],
})
export class CustomersModule {}
