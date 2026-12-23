import { ApiProperty } from '@nestjs/swagger';
import { IsString, Length, Matches } from 'class-validator';

export class TotpCodeDto {
  @ApiProperty({ example: '123456', description: '6-digit TOTP code' })
  @IsString()
  @Matches(/^\d{6}$/, { message: 'TOTP code must be a 6-digit number' })
  code!: string;
}

export class SecondFactorDto {
  @ApiProperty({
    example: '123456',
    description: '6-digit code from the 2FA app, or a recovery code',
  })
  @IsString()
  @Length(6, 24)
  code!: string;
}
