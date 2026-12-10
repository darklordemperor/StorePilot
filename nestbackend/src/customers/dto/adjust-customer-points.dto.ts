import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, IsString, MaxLength } from 'class-validator';

export class AdjustCustomerPointsDto {
  @ApiProperty({
    example: 50,
    description: 'Positive to add, negative to deduct',
  })
  @Type(() => Number)
  @IsInt()
  points: number;

  @ApiPropertyOptional({ maxLength: 200 })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  note?: string;
}
