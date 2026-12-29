import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsDateString,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  Min,
} from 'class-validator';

export class CreateGiftCardDto {
  @ApiProperty()
  @IsUUID()
  storeId: string;

  @ApiProperty({ example: 'GC-2026-001', maxLength: 40 })
  @IsString()
  @MaxLength(40)
  code: string;

  @ApiProperty({ minimum: 0.01, example: 50 })
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  initialBalance: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  customerId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  expiresAt?: string;
}

export class RedeemGiftCardDto {
  @ApiPropertyOptional({
    format: 'uuid',
    description: 'Reuse the same UUID for retries of one redemption.',
  })
  @IsOptional()
  @IsUUID('4')
  redemptionId?: string;

  @ApiProperty()
  @IsUUID()
  storeId: string;

  @ApiProperty({ example: 'GC-2026-001', maxLength: 40 })
  @IsString()
  @MaxLength(40)
  code: string;

  @ApiProperty({ minimum: 0.01, example: 15 })
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  amount: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  salesOrderId?: string;

  @ApiPropertyOptional({ maxLength: 200 })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  note?: string;
}

export class AdjustGiftCardDto {
  @ApiProperty({ example: 25 })
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  amount: number;

  @ApiPropertyOptional({ maxLength: 200 })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  note?: string;
}

export class TopUpGiftCardDto {
  @ApiProperty({ minimum: 0.01, example: 25 })
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  amount: number;

  @ApiPropertyOptional({ maxLength: 200 })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  note?: string;
}

export class UpdateGiftCardStatusDto {
  @ApiProperty({ example: false })
  @IsBoolean()
  isActive: boolean;
}
