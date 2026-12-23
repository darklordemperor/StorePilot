import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional, IsUUID } from 'class-validator';
import { PaginationQueryDto } from '../../common/dto/pagination-query.dto';

const views = ['current', 'archived'] as const;
const uses = ['parent', 'component'] as const;

export class ProductsQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({
    enum: views,
    description: 'Leave out for both current and archived products',
  })
  @IsOptional()
  @IsIn(views)
  view?: (typeof views)[number];

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  categoryId?: string;

  @ApiPropertyOptional({
    enum: uses,
    description: 'Only products that can have variants, or be in a bundle',
  })
  @IsOptional()
  @IsIn(uses)
  usableAs?: (typeof uses)[number];
}
