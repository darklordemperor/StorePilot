import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  Equals,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsUUID,
  Matches,
  Max,
  Min,
} from 'class-validator';
import { PageQueryDto } from '../common/dto/pagination-query.dto';
import type { ServiceLevel } from './safety';

export class PlanQuery extends PageQueryDto {
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  storeId?: string;
  @ApiProperty({ format: 'uuid' }) @IsUUID() branchId!: string;
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  sourceBranchId?: string;
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  productId?: string;
  @ApiPropertyOptional({ enum: [30, 60, 90], default: 60 })
  @IsOptional()
  @Type(() => Number)
  @IsIn([30, 60, 90])
  days?: number;
  @ApiPropertyOptional({ enum: [90, 95, 99], default: 95 })
  @IsOptional()
  @Type(() => Number)
  @IsIn([90, 95, 99])
  serviceLevel?: ServiceLevel;
  @ApiPropertyOptional({ default: 20 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(100)
  annualCarryPct?: number;
  @ApiPropertyOptional({ default: 0 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(100000)
  orderCost?: number;
  @ApiPropertyOptional({ default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(365)
  transferDays?: number;
  @ApiPropertyOptional({ default: 0 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(100000)
  transferUnitCost?: number;
  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(1000000000)
  budget?: number;
}
export class ConfirmPlan {
  @ApiProperty({ format: 'uuid' }) @IsUUID('4') requestId!: string;
  @ApiProperty() @Matches(/^[a-f0-9]{64}$/) quote!: string;
  @ApiProperty({ example: true }) @Equals(true) confirmed!: boolean;
}
