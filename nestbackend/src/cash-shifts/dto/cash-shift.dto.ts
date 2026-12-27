import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsEnum,
  IsNumber,
  IsOptional,
  IsString,
  MaxLength,
  Min,
} from 'class-validator';
import { PaginationQueryDto } from '../../common/dto/pagination-query.dto';
import {
  CashShiftMovementType,
  CashShiftStatus,
} from '../../generated/prisma/enums';

export class OpenCashShiftDto {
  @ApiProperty()
  @IsString()
  branchId: string;

  @ApiProperty({ example: 1500, minimum: 0 })
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  openingFloat: number;

  @ApiPropertyOptional({ maxLength: 300 })
  @IsOptional()
  @IsString()
  @MaxLength(300)
  note?: string;
}

export class CloseCashShiftDto {
  @ApiProperty({ example: 4250, minimum: 0 })
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  countedCash: number;

  @ApiPropertyOptional({ maxLength: 300 })
  @IsOptional()
  @IsString()
  @MaxLength(300)
  note?: string;
}

export class CashShiftQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({ enum: CashShiftStatus })
  @IsOptional()
  @IsEnum(CashShiftStatus)
  status?: CashShiftStatus;

  @ApiPropertyOptional({
    description: 'Only shifts whose cash did not match and is not reviewed yet',
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    value === 'true' ? true : value === 'false' ? false : value,
  )
  @IsBoolean()
  needsReview?: boolean;
}

export class ReviewCashShiftDto {
  @ApiPropertyOptional({ maxLength: 300 })
  @IsOptional()
  @IsString()
  @MaxLength(300)
  note?: string;
}

export class AddCashShiftMovementDto {
  @ApiProperty({ enum: CashShiftMovementType })
  @IsEnum(CashShiftMovementType)
  type: CashShiftMovementType;

  @ApiProperty({ example: 500, minimum: 0.01 })
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  amount: number;

  @ApiPropertyOptional({ maxLength: 300 })
  @IsOptional()
  @IsString()
  @MaxLength(300)
  reason?: string;
}
