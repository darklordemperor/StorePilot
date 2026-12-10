import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsOptional,
  IsString,
  Matches,
  Validate,
  ValidatorConstraint,
  type ValidatorConstraintInterface,
} from 'class-validator';

@ValidatorConstraint({ name: 'isIanaTimeZone', async: false })
export class IsIanaTimeZoneConstraint implements ValidatorConstraintInterface {
  validate(value: unknown) {
    if (typeof value !== 'string' || !value.trim()) return false;
    try {
      new Intl.DateTimeFormat('en-US', { timeZone: value.trim() });
      return true;
    } catch {
      return false;
    }
  }

  defaultMessage() {
    return 'timezone must be a valid IANA time zone (for example Asia/Bangkok)';
  }
}

export class StoreOptionalFieldsDto {
  @ApiPropertyOptional({ example: 'DTM' })
  @IsOptional()
  @IsString()
  code?: string;

  @ApiPropertyOptional({ example: 'Primary retail store' })
  @IsOptional()
  @IsString()
  description?: string;

  @ApiPropertyOptional({ example: 'USD' })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toUpperCase() : value,
  )
  @IsOptional()
  @IsString()
  @Matches(/^[A-Z]{3}$/, {
    message:
      'currency must be a 3-letter ISO-4217 code (for example USD or THB)',
  })
  currency?: string;

  @ApiPropertyOptional({ example: 'Asia/Bangkok' })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsOptional()
  @IsString()
  @Validate(IsIanaTimeZoneConstraint)
  timezone?: string;
}

export class CreateStoreDto extends StoreOptionalFieldsDto {
  @ApiProperty({ example: 'Downtown Market' })
  @IsString()
  name: string;
}
