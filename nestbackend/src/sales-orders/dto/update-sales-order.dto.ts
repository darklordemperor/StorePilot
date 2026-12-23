import { ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsEnum,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
} from 'class-validator';
import { SalesOrderStatus } from '../../generated/prisma/enums';

export class UpdateSalesOrderDto {
  @ApiPropertyOptional({ enum: SalesOrderStatus })
  @IsOptional()
  @IsEnum(SalesOrderStatus)
  status?: SalesOrderStatus;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  customerId?: string;

  @ApiPropertyOptional({
    maxLength: 60,
    example: 'GC-VIP-100',
    description:
      'Gift card that pays for a draft. Charged when the draft is completed.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(60)
  giftCardCode?: string;
}
