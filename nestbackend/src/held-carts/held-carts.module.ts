import { Module } from '@nestjs/common';
import { HeldCartsController } from './held-carts.controller';
import { HeldCartsService } from './held-carts.service';

@Module({
  controllers: [HeldCartsController],
  providers: [HeldCartsService],
})
export class HeldCartsModule {}
