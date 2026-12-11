import { ApiProperty } from '@nestjs/swagger';
import { IsInt, IsUUID, Max, Min } from 'class-validator';

export class SaveReorderRuleDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  productId: string;

  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  branchId: string;

  @ApiProperty({
    minimum: 0,
    maximum: 2_147_483_646,
    description: 'A balance at or below this level needs replenishment.',
  })
  @IsInt()
  @Min(0)
  @Max(2_147_483_646)
  minimum: number;

  @ApiProperty({
    minimum: 1,
    maximum: 2_147_483_647,
    description:
      'Desired balance after replenishment. Must exceed the minimum.',
  })
  @IsInt()
  @Min(1)
  @Max(2_147_483_647)
  target: number;
}
