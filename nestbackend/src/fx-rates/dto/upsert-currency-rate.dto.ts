import { ApiProperty } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { IsNumber, IsString, Length, Min } from 'class-validator';

export class UpsertCurrencyRateDto {
  @ApiProperty({ example: 'USD', minLength: 3, maxLength: 10 })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toUpperCase() : value,
  )
  @IsString()
  @Length(3, 10)
  baseCurrency: string;

  @ApiProperty({ example: 'THB', minLength: 3, maxLength: 10 })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toUpperCase() : value,
  )
  @IsString()
  @Length(3, 10)
  quoteCurrency: string;

  @ApiProperty({ example: 34.5, minimum: 0.000001 })
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 6 })
  @Min(0.000001)
  rate: number;
}
