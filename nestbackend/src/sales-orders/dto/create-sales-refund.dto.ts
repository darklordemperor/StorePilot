import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayNotEmpty,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

class SalesRefundItemDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  salesOrderItemId: string;

  @ApiProperty({ minimum: 1, maximum: 2_147_483_647 })
  @IsInt()
  @Min(1)
  @Max(2_147_483_647)
  quantity: number;
}

export class CreateSalesRefundDto {
  @ApiProperty({
    format: 'uuid',
    description: 'Reuse this reference when retrying the same refund.',
  })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.toLowerCase() : value,
  )
  @IsUUID('4')
  refundId: string;

  @ApiProperty({ type: [SalesRefundItemDto], minItems: 1 })
  @IsArray()
  @ArrayNotEmpty()
  @IsObject({ each: true })
  @ArrayUnique((item: SalesRefundItemDto | null) => item?.salesOrderItemId)
  @ValidateNested({ each: true })
  @Type(() => SalesRefundItemDto)
  items: SalesRefundItemDto[];

  @ApiPropertyOptional({
    description:
      'When true, issue the refund value onto a store gift card instead of cash.',
  })
  @IsOptional()
  @IsBoolean()
  refundToGiftCard?: boolean;

  @ApiPropertyOptional({
    example: 'GC-2026-001',
    maxLength: 40,
    description:
      'Optional existing store gift card code to credit; if omitted a new code is minted.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(40)
  giftCardCode?: string;
}
