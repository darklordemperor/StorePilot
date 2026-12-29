import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsEmail,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';

export class SupplierContactDto {
  @ApiPropertyOptional({ minimum: 1, maximum: 1000000, default: 1 })
  @ValidateIf((_dto, value: unknown) => value !== undefined)
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(1000000)
  minimumOrderUnits?: number;

  @ApiPropertyOptional({ minimum: 1, maximum: 1000000, default: 1 })
  @ValidateIf((_dto, value: unknown) => value !== undefined)
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(1000000)
  packSize?: number;
  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 254 })
  @IsOptional()
  @IsEmail()
  @MaxLength(254)
  email?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 50 })
  @IsOptional()
  @IsString()
  @MaxLength(50)
  phone?: string | null;

  @ApiPropertyOptional({ minimum: 0, maximum: 365, default: 3 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(365)
  leadTimeDays?: number;
}

export class SupplierDetailsDto extends SupplierContactDto {
  @ApiProperty({ maxLength: 150 })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @IsNotEmpty()
  @MaxLength(150)
  name: string;
}

export class CreateSupplierDto extends SupplierDetailsDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  storeId: string;
}

export class UpdateSupplierDto extends SupplierContactDto {
  @ApiPropertyOptional({ maxLength: 150 })
  @ValidateIf((_dto, value: unknown) => value !== undefined)
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @IsNotEmpty()
  @MaxLength(150)
  name?: string;
}
