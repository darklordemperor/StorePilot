import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsArray,
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  ValidateNested,
} from 'class-validator';
import { SalesOrderStatus } from '../../generated/prisma/enums';
import { CreateSalesOrderItemDto } from './create-sales-order-item.dto';

const initialStatuses = [
  SalesOrderStatus.DRAFT,
  SalesOrderStatus.COMPLETED,
] as const;

export class CreateSalesOrderDto {
  @ApiProperty({ example: 'SO-1001' })
  @IsString()
  orderNumber: string;

  @ApiPropertyOptional({
    enum: initialStatuses,
    default: SalesOrderStatus.COMPLETED,
  })
  @IsOptional()
  @IsIn(initialStatuses)
  status?: (typeof initialStatuses)[number];

  @ApiProperty()
  @IsUUID()
  storeId: string;

  @ApiProperty()
  @IsUUID()
  branchId: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  customerId?: string;

  @ApiProperty({ type: [CreateSalesOrderItemDto] })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CreateSalesOrderItemDto)
  items: CreateSalesOrderItemDto[];
}
