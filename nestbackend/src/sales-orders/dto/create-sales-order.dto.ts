import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsArray,
  ArrayNotEmpty,
  ArrayMaxSize,
  IsObject,
  IsNotEmpty,
  IsBoolean,
  IsEnum,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { PaymentMethod, SalesOrderStatus } from '../../generated/prisma/enums';
import { CreateSalesOrderItemDto } from './create-sales-order-item.dto';

const initialStatuses = [
  SalesOrderStatus.DRAFT,
  SalesOrderStatus.COMPLETED,
] as const;

export class SalesOrderPaymentInputDto {
  @ApiProperty({ enum: PaymentMethod, example: PaymentMethod.CASH })
  @IsEnum(PaymentMethod)
  method: PaymentMethod;

  @ApiProperty({ minimum: 0.01, example: 50 })
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  amount: number;

  @ApiPropertyOptional({ maxLength: 80 })
  @IsOptional()
  @IsString()
  @MaxLength(80)
  reference?: string;
}

export class CreateSalesOrderDto {
  @ApiPropertyOptional({
    format: 'uuid',
    description: 'Reuse this key when retrying the same sale.',
  })
  @IsOptional()
  @IsUUID()
  idempotencyKey?: string;

  @ApiProperty({ example: 'SO-1001', maxLength: 80, minLength: 1 })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsNotEmpty()
  @MaxLength(80)
  @IsString()
  orderNumber: string;

  @ApiPropertyOptional({
    enum: initialStatuses,
    default: SalesOrderStatus.COMPLETED,
  })
  @IsOptional()
  @IsIn(initialStatuses)
  status?: (typeof initialStatuses)[number];

  @ApiProperty()
  @IsUUID()
  storeId: string;

  @ApiProperty()
  @IsUUID()
  branchId: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  customerId?: string;

  @ApiPropertyOptional({ minimum: 0, example: 0 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  discountAmount?: number;

  @ApiPropertyOptional({
    minimum: 0,
    maximum: 100,
    example: 7,
    description:
      'Tax / VAT percentage applied after discount (0-100). Defaults to the rate of the store.',
  })
  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(100)
  taxRate?: number;

  @ApiPropertyOptional({
    description:
      'Whether the prices already contain the tax. Defaults to the setting of the store.',
  })
  @IsOptional()
  @IsBoolean()
  taxInclusive?: boolean;

  @ApiPropertyOptional({ enum: PaymentMethod, default: PaymentMethod.CASH })
  @IsOptional()
  @IsEnum(PaymentMethod)
  paymentMethod?: PaymentMethod;

  @ApiPropertyOptional({
    type: [SalesOrderPaymentInputDto],
    maxItems: 100,
    description:
      'Optional split-tender payment breakdown whose amounts must sum to the order total.',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @IsObject({ each: true })
  @ValidateNested({ each: true })
  @Type(() => SalesOrderPaymentInputDto)
  payments?: SalesOrderPaymentInputDto[];

  @ApiPropertyOptional({ maxLength: 40, example: 'WELCOME10' })
  @IsOptional()
  @IsString()
  @MaxLength(40)
  promoCode?: string;

  @ApiPropertyOptional({ minimum: 0, example: 0 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  pointsToRedeem?: number;

  @ApiPropertyOptional({ maxLength: 60, example: 'GC-VIP-100' })
  @IsOptional()
  @IsString()
  @MaxLength(60)
  giftCardCode?: string;

  @ApiProperty({ type: [CreateSalesOrderItemDto], minItems: 1, maxItems: 100 })
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(100)
  @IsObject({ each: true })
  @ValidateNested({ each: true })
  @Type(() => CreateSalesOrderItemDto)
  items: CreateSalesOrderItemDto[];
}
