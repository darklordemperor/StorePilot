import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, Max, Min } from 'class-validator';

export class UpdateInventoryStockDto {
  @ApiPropertyOptional({ example: 30, minimum: 0, maximum: 2147483647 })
  @Max(2147483647)
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  quantity?: number;
}
