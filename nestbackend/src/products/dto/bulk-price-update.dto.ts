import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsIn,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  MinLength,
} from 'class-validator';

export class BulkPriceUpdateDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  storeId!: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  categoryId?: string;

  @ApiProperty({ enum: ['PERCENTAGE', 'FIXED'], example: 'PERCENTAGE' })
  @IsIn(['PERCENTAGE', 'FIXED'])
  mode!: 'PERCENTAGE' | 'FIXED';

  @ApiProperty({
    example: 5,
    description:
      'Percentage delta (e.g. 5 for +5%, -10 for -10%) or fixed amount delta',
  })
  @Type(() => Number)
  @IsNumber()
  delta!: number;

  @ApiProperty({ example: 'Q4 seasonal price adjustment' })
  @IsString()
  @MinLength(2)
  @MaxLength(200)
  reason!: string;
}
