import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsBoolean,
  IsDateString,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
export class ContactDto {
  @ApiProperty() @IsUUID() storeId!: string;
  @ApiProperty() @IsUUID() customerId!: string;
}
export class ConsentDto extends ContactDto {
  @ApiProperty() @IsBoolean() enabled!: boolean;
}
export class ExpiryDto extends ContactDto {
  @ApiProperty() @IsInt() @Min(1) @Max(2147483647) expected!: number;
}
export const segments = [
  'ALL',
  'ACTIVE',
  'CHAMPION',
  'AT_RISK',
  'DORMANT',
] as const;
export class CampaignDto {
  @ApiProperty() @IsUUID() storeId!: string;
  @ApiProperty() @MaxLength(80) @Matches(/\S/) name!: string;
  @ApiProperty({ enum: segments })
  @IsIn(segments)
  segment!: (typeof segments)[number];
  @ApiProperty()
  @IsDateString({ strict: true })
  @Matches(/(Z|[+-]\d\d:\d\d)$/)
  startsAt!: string;
  @ApiProperty()
  @IsDateString({ strict: true })
  @Matches(/(Z|[+-]\d\d:\d\d)$/)
  endsAt!: string;
  @ApiProperty()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  @Max(100000000)
  budget!: number;
  @ApiProperty()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(100000000)
  cost!: number;
  @ApiProperty()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  @Max(1000000)
  discount!: number;
  @ApiPropertyOptional()
  @IsOptional()
  @Matches(/^[a-f0-9]{64}$/)
  quote?: string;
}
