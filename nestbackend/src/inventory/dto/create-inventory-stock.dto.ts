import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, IsUUID, Max, Min } from 'class-validator';

export class CreateInventoryStockDto {
  @ApiProperty()
  @IsUUID()
  productId: string;

  @ApiProperty()
  @IsUUID()
  branchId: string;

  @ApiProperty({ example: 25, minimum: 0, maximum: 2147483647 })
  @Max(2147483647)
  @Type(() => Number)
  @IsInt()
  @Min(0)
  quantity: number;
}
