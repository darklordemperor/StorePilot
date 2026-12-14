import { Controller, Get, Header, Param } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { SalesOrdersService } from './sales-orders.service';

@ApiTags('public-receipts')
@Controller('public/receipts')
export class PublicReceiptsController {
  constructor(private readonly salesOrdersService: SalesOrdersService) {}

  @Throttle({ default: { ttl: 60_000, limit: 30 } })
  @Header('Cache-Control', 'private, no-store')
  @Get(':token')
  @ApiOperation({
    summary:
      'View a customer-facing digital receipt by signed verification token',
  })
  findByToken(@Param('token') token: string) {
    return this.salesOrdersService.findPublicReceipt(token);
  }
}
