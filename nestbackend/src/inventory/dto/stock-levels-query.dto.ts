import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional, IsUUID } from 'class-validator';
import { PaginationQueryDto } from '../../common/dto/pagination-query.dto';

const views = ['all', 'low', 'attention'] as const;

export class StockLevelsQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({
    enum: views,
    default: 'all',
    description:
      'low: only products to reorder, most needed first. attention: active products, low ones first, then the least stock.',
  })
  @IsOptional()
  @IsIn(views)
  view?: (typeof views)[number];

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  productId?: string;
}
