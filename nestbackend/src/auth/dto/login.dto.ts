import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsEmail,
  IsOptional,
  IsString,
  Length,
  MinLength,
} from 'class-validator';

export class LoginDto {
  @ApiProperty({ example: 'owner@storepilot.local' })
  @IsEmail()
  email: string;

  @ApiProperty({ minLength: 8, example: 'password123' })
  @IsString()
  @MinLength(8)
  password: string;

  @ApiPropertyOptional({
    example: '123456',
    description: '6-digit code from the 2FA app, or a recovery code',
  })
  @IsOptional()
  @IsString()
  @Length(6, 24)
  totpCode?: string;
}
