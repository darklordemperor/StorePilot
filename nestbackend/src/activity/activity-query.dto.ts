import { ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsDateString,
  IsIn,
  IsOptional,
  Matches,
  MaxLength,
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
  ADJUSTMENTS: [ActivityAction.STOCK_ADJUSTED],
  ROLES: [ActivityAction.USER_ROLE_CHANGED],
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
    description: 'First day in Asia/Bangkok, inclusive.',
  })
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  @IsDateString({ strict: true })
  startDate?: string;

  @ApiPropertyOptional({
    format: 'date',
    description: 'Last day in Asia/Bangkok, inclusive.',
  })
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  @IsDateString({ strict: true })
  endDate?: string;
}
