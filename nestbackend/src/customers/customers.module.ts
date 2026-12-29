import { Module } from '@nestjs/common';
import { CustomersController } from './customers.controller';
import { CustomersService } from './customers.service';
import { CrmController } from './crm/crm.controller';

@Module({
  controllers: [CustomersController, CrmController],
  providers: [CustomersService],
})
export class CustomersModule {}
