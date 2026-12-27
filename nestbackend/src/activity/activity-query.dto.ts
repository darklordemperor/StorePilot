import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsDateString,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { PaginationQueryDto } from '../common/dto/pagination-query.dto';
import { ActivityAction } from '../generated/prisma/enums';

export const activityCategories = {
  SALES: [
    ActivityAction.SALE_CREATED,
    ActivityAction.SALE_COMPLETED,
    ActivityAction.SALE_EDITED,
    ActivityAction.SALE_CANCELLED,
    ActivityAction.SALE_DELETED,
  ],
  REFUNDS: [ActivityAction.REFUND_ISSUED],
  TRANSFERS: [
    ActivityAction.TRANSFER_REQUESTED,
    ActivityAction.TRANSFER_APPROVED,
    ActivityAction.TRANSFER_RECEIVED,
    ActivityAction.TRANSFER_CANCELLED,
  ],
  ADJUSTMENTS: [
    ActivityAction.STOCK_ADJUSTED,
    ActivityAction.LOYALTY_POINTS_ADJUSTED,
  ],
  PURCHASES: [
    ActivityAction.PURCHASE_ORDERED,
    ActivityAction.PURCHASE_RECEIVED,
    ActivityAction.PURCHASE_CANCELLED,
  ],
  COUNTS: [
    ActivityAction.STOCK_COUNT_RECONCILED,
    ActivityAction.STOCK_COUNT_RECOUNT_REQUESTED,
  ],
  CATALOG: [
    ActivityAction.PRODUCT_ARCHIVED,
    ActivityAction.BRANCH_ARCHIVED,
    ActivityAction.SUPPLIER_ARCHIVED,
    ActivityAction.PRODUCT_RESTORED,
    ActivityAction.BRANCH_RESTORED,
    ActivityAction.SUPPLIER_RESTORED,
    ActivityAction.PROMO_CODE_CREATED,
    ActivityAction.PROMO_CODE_UPDATED,
    ActivityAction.PROMO_CODE_DELETED,
  ],
  ROLES: [
    ActivityAction.USER_ROLE_CHANGED,
    ActivityAction.USER_BANNED,
    ActivityAction.USER_UNBANNED,
    ActivityAction.USER_DELETED,
  ],
  SHIFTS: [
    ActivityAction.CASH_SHIFT_OPENED,
    ActivityAction.CASH_SHIFT_CLOSED,
    ActivityAction.CASH_SHIFT_MOVEMENT_RECORDED,
    ActivityAction.CASH_SHIFT_REVIEWED,
    ActivityAction.EXPENSE_CREATED,
    ActivityAction.EXPENSE_UPDATED,
    ActivityAction.EXPENSE_DELETED,
  ],
};

const categories = Object.keys(activityCategories);

export class ActivityQueryDto extends PaginationQueryDto {
  @IsOptional()
  @MaxLength(200)
  declare search?: string;

  @ApiPropertyOptional({ enum: categories })
  @IsOptional()
  @IsIn(categories)
  category?: keyof typeof activityCategories;

  @ApiPropertyOptional({
    format: 'date',
    description:
      'First day in the store timezone (default Asia/Bangkok), inclusive.',
  })
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  @IsDateString({ strict: true })
  startDate?: string;

  @ApiPropertyOptional({
    format: 'date',
    description:
      'Last day in the store timezone (default Asia/Bangkok), inclusive.',
  })
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  @IsDateString({ strict: true })
  endDate?: string;
}

export class ApiErrorLookupQueryDto {
  @ApiPropertyOptional({ maxLength: 100 })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  errorId?: string;

  @ApiPropertyOptional({ minimum: 400, maximum: 599 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(400)
  @Max(599)
  statusCode?: number;

  @ApiPropertyOptional({ minimum: 1, maximum: 200 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  limit?: number;
}
