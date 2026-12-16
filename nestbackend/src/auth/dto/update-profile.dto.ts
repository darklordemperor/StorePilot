import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
  ValidateIf,
} from 'class-validator';

export class UpdateProfileDto {
  @ApiPropertyOptional({ example: 'Store Owner', maxLength: 120 })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  name?: string;

  @ApiPropertyOptional({
    nullable: true,
    example: '/api/auth/avatars/user-1.png',
    maxLength: 2048,
  })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsString()
  @MaxLength(2048)
  avatarUrl?: string | null;
}

export class UploadAvatarDto {
  @ApiProperty({
    description: 'Base64 PNG/JPEG/WebP data URL (max 2 MB) or https:// URL',
  })
  @IsString()
  @IsNotEmpty()
  dataUrl!: string;
}
