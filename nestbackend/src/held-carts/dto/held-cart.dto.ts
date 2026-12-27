import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsEnum,
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { PaymentMethod } from '../../generated/prisma/enums';

export class HeldCartLineDto {
  @ApiProperty()
  @IsUUID()
  productId: string;

  @ApiProperty({ example: '2' })
  @IsString()
  @MaxLength(20)
  quantity: string;
}

/** The fields of the order form as they were typed, so amounts are strings. */
export class HeldCartFormDto {
  @ApiProperty({ maxLength: 100 })
  @IsString()
  @MaxLength(100)
  orderNumber: string;

  @ApiProperty({ enum: ['DRAFT', 'COMPLETED'] })
  @IsIn(['DRAFT', 'COMPLETED'])
  status: 'DRAFT' | 'COMPLETED';

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  customerId?: string;

  @ApiPropertyOptional({ maxLength: 200 })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  customerName?: string;

  @ApiProperty({ enum: PaymentMethod })
  @IsEnum(PaymentMethod)
  paymentMethod: PaymentMethod;

  @ApiProperty()
  @IsBoolean()
  splitPayment: boolean;

  @ApiProperty({ enum: PaymentMethod })
  @IsEnum(PaymentMethod)
  secondaryPaymentMethod: PaymentMethod;

  @ApiProperty({ example: '0' })
  @IsString()
  @MaxLength(20)
  secondaryPaymentAmount: string;

  @ApiProperty({ example: '0' })
  @IsString()
  @MaxLength(20)
  discountAmount: string;

  @ApiPropertyOptional({
    description: 'Left out when the rate of the store applies',
  })
  @IsOptional()
  @IsString()
  @MaxLength(20)
  taxRate?: string;

  @ApiProperty()
  @IsString()
  @MaxLength(100)
  promoCode: string;

  @ApiProperty({ example: '0' })
  @IsString()
  @MaxLength(20)
  pointsToRedeem: string;

  @ApiProperty()
  @IsString()
  @MaxLength(100)
  giftCardCode: string;

  @ApiProperty({ type: [HeldCartLineDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => HeldCartLineDto)
  lines: HeldCartLineDto[];
}

export class CreateHeldCartDto {
  @ApiProperty()
  @IsUUID()
  branchId: string;

  @ApiProperty({ maxLength: 300 })
  @IsString()
  @MaxLength(300)
  label: string;

  @ApiProperty({ type: HeldCartFormDto })
  @ValidateNested()
  @Type(() => HeldCartFormDto)
  form: HeldCartFormDto;
}
