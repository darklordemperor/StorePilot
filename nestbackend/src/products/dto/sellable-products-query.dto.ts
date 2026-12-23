import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { ArrayMaxSize, IsOptional, IsUUID } from 'class-validator';
import { PaginationQueryDto } from '../../common/dto/pagination-query.dto';

export class SellableProductsQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({
    type: String,
    description: 'Only these products: ids separated by commas, at most 50',
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.split(',') : value,
  )
  @ArrayMaxSize(50)
  @IsUUID(undefined, { each: true })
  ids?: string[];
}
