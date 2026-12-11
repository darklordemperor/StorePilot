import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayNotEmpty,
  IsArray,
  IsInt,
  IsObject,
  IsOptional,
  IsUUID,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';

export class StockTransferLineDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  productId: string;

  @ApiProperty({ minimum: 1, maximum: 2_147_483_647 })
  @IsInt()
  @Min(1)
  @Max(2_147_483_647)
  quantity: number;
}

export class CreateStockTransferDto {
  @ApiPropertyOptional({
    format: 'uuid',
    description:
      'Single-item requests can pass productId and quantity instead of items.',
  })
  @IsOptional()
  @IsUUID()
  productId?: string;

  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  sourceBranchId: string;

  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  destinationBranchId: string;

  @ApiPropertyOptional({
    minimum: 1,
    maximum: 2_147_483_647,
    description: 'Quantity for a single-item request.',
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(2_147_483_647)
  quantity?: number;

  @ApiPropertyOptional({ type: [StockTransferLineDto], minItems: 1 })
  @IsOptional()
  @IsArray()
  @ArrayNotEmpty()
  @IsObject({ each: true })
  @ValidateNested({ each: true })
  @Type(() => StockTransferLineDto)
  items?: StockTransferLineDto[];
}
