import { ApiProperty } from '@nestjs/swagger';
import { IsEmail, IsString, MaxLength } from 'class-validator';

export class ResendConfirmationDto {
  @ApiProperty({ example: 'staff@storepilot.local' })
  @IsEmail()
  email: string;
}

export class ConfirmEmailDto {
  @ApiProperty({ description: 'The token from the emailed link' })
  @IsString()
  @MaxLength(1000)
  token: string;
}
