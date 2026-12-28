import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayNotEmpty,
  ArrayMaxSize,
  IsArray,
  IsInt,
  IsISO8601,
  IsObject,
  IsOptional,
  IsUUID,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';

class DraftItemDto {
  @ApiPropertyOptional({ description: 'ID of an existing draft line.' })
  @IsOptional()
  @IsUUID()
  id?: string;

  @ApiProperty()
  @IsUUID()
  productId: string;

  @ApiProperty({ minimum: 1, maximum: 2_147_483_647 })
  @IsInt()
  @Min(1)
  @Max(2_147_483_647)
  quantity: number;
}

export class UpdateDraftItemsDto {
  @ApiProperty({
    type: String,
    format: 'date-time',
    description: 'The order’s updatedAt value when it was opened.',
  })
  @IsISO8601({ strict: true })
  updatedAt: string;

  @ApiProperty({ type: [DraftItemDto], minItems: 1, maxItems: 100 })
  @ArrayMaxSize(100)
  @IsArray()
  @ArrayNotEmpty()
  @IsObject({ each: true })
  @ValidateNested({ each: true })
  @Type(() => DraftItemDto)
  items: DraftItemDto[];
}
