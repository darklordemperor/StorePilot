import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  Min,
  MaxLength,
} from 'class-validator';

export class PageQueryDto {
  @ApiPropertyOptional({ minimum: 1, maximum: 100, default: 50 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;

  @ApiPropertyOptional({ minimum: 0, default: 0, maximum: 2147483647 })
  @Max(2147483647)
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  offset?: number;

  @ApiPropertyOptional({ minimum: 1, maximum: 21474837 })
  @Max(21474837)
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;
}

export class PaginationQueryDto extends PageQueryDto {
  @ApiPropertyOptional({
    description: 'UUID cursor of the last record for O(1) keyset pagination',
  })
  @IsOptional()
  @IsUUID()
  cursor?: string;

  @ApiPropertyOptional({ maxLength: 200 })
  @MaxLength(200)
  @IsOptional()
  @IsString()
  search?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  storeId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  branchId?: string;
}

export function resolvePaginationSkip(
  query?: Pick<PaginationQueryDto, 'offset' | 'page' | 'limit' | 'cursor'>,
): number | undefined {
  if (query?.cursor) return 1;
  if (query?.offset !== undefined) return query.offset;
  if (query?.page && query?.limit) return (query.page - 1) * query.limit;
  return undefined;
}

export function resolveCursorOption(
  query?: Pick<PaginationQueryDto, 'cursor'>,
): { id: string } | undefined {
  return query?.cursor ? { id: query.cursor } : undefined;
}

/** Single-id lists only. Preserve unlimited legacy reads unless paging is requested. */
export function listWindow(query?: PaginationQueryDto, fallback?: number) {
  const take = query?.limit ?? fallback ?? (query?.page ? 50 : undefined);
  const cursor = resolveCursorOption(query);
  return {
    take,
    skip: resolvePaginationSkip({ ...query, limit: take }),
    ...(cursor && { cursor }),
  };
}
