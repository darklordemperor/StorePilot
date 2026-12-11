import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsInt,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

export class BundleComponentInputDto {
  @ApiProperty()
  @IsUUID()
  componentProductId: string;

  @ApiProperty({ minimum: 1, example: 2 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  quantity: number;
}

export class CreateProductDto {
  @ApiProperty({ example: 'Cold Brew Coffee' })
  @IsString()
  name: string;

  @ApiProperty({ example: 'CB-001' })
  @IsString()
  sku: string;

  @ApiPropertyOptional({ example: '8851234567890' })
  @IsOptional()
  @IsString()
  barcode?: string;

  @ApiPropertyOptional({ example: 'https://cdn.example.com/coffee.png' })
  @IsOptional()
  @IsString()
  @MaxLength(2048)
  imageUrl?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  preferredSupplierId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  description?: string;

  @ApiProperty({ example: 4.5 })
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  price: number;

  @ApiPropertyOptional({ example: 2.1 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  cost?: number;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @ApiProperty()
  @IsUUID()
  storeId: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  categoryId?: string;

  @ApiPropertyOptional({
    description: 'Optional parent product ID for variant SKUs.',
  })
  @IsOptional()
  @IsUUID()
  parentProductId?: string;

  @ApiPropertyOptional({ example: { size: 'L', color: 'Black' } })
  @IsOptional()
  @IsObject()
  variantAttributes?: Record<string, string>;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  isBundle?: boolean;

  @ApiPropertyOptional({ type: [BundleComponentInputDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => BundleComponentInputDto)
  bundleComponents?: BundleComponentInputDto[];
}

export class UploadProductImageDto {
  @ApiProperty({
    description:
      'Validated HTTPS image URL or base64 data URL (image/png, image/jpeg, image/webp; max 2 MB).',
  })
  @IsString()
  @MaxLength(3_000_000)
  dataUrl: string;
}
