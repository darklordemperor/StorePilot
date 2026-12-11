import { ApiProperty } from '@nestjs/swagger';
import { IsUUID } from 'class-validator';
import { CreateSalesOrderItemDto } from '../../sales-orders/dto/create-sales-order-item.dto';

export class CreateSalesOrderItemRecordDto extends CreateSalesOrderItemDto {
  @ApiProperty()
  @IsUUID()
  salesOrderId: string;
}
