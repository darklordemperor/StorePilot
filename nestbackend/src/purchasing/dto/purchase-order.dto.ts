import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayNotEmpty,
  ArrayUnique,
  IsArray,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { PaginationQueryDto } from '../../common/dto/pagination-query.dto';

const purchaseOrderViews = ['awaiting', 'received', 'cancelled'] as const;

export class PurchaseOrderQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({ enum: purchaseOrderViews })
  @IsOptional()
  @IsIn(purchaseOrderViews)
  view?: (typeof purchaseOrderViews)[number];
}

export class PurchaseQuantityDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  productId: string;

  @ApiProperty({ minimum: 1, maximum: 2_147_483_647 })
  @IsInt()
  @Min(1)
  @Max(2_147_483_647)
  quantity: number;
}

export class PurchaseOrderLineDto extends PurchaseQuantityDto {
  @ApiProperty({ minimum: 0, maximum: 9_999_999_999.99 })
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(9_999_999_999.99)
  unitCost: number;
}

export class CreatePurchaseOrderDto {
  @ApiProperty({ maxLength: 80 })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @IsNotEmpty()
  @MaxLength(80)
  orderNumber: string;

  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  branchId: string;

  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  supplierId: string;

  @ApiProperty({ type: [PurchaseOrderLineDto], minItems: 1, maxItems: 100 })
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(100)
  @IsObject({ each: true })
  @ArrayUnique((item: PurchaseOrderLineDto | null) => item?.productId)
  @ValidateNested({ each: true })
  @Type(() => PurchaseOrderLineDto)
  items: PurchaseOrderLineDto[];
}

export class ReceivePurchaseOrderDto {
  @ApiProperty({
    format: 'uuid',
    description: 'Reuse this ID when retrying the same delivery.',
  })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.toLowerCase() : value,
  )
  @IsUUID('4')
  receiptId: string;

  @ApiProperty({ type: [PurchaseQuantityDto], minItems: 1, maxItems: 100 })
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(100)
  @IsObject({ each: true })
  @ArrayUnique((item: PurchaseQuantityDto | null) => item?.productId)
  @ValidateNested({ each: true })
  @Type(() => PurchaseQuantityDto)
  items: PurchaseQuantityDto[];
}

export class CancelPurchaseOrderDto {
  @ApiPropertyOptional({ maxLength: 500 })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}

export class GenerateLowStockPosDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  branchId: string;

  @ApiPropertyOptional({
    format: 'uuid',
    description:
      'Optional fallback supplier ID for low-stock products without a preferredSupplierId.',
  })
  @IsOptional()
  @IsUUID()
  fallbackSupplierId?: string;
}
