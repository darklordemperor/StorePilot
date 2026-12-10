import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString } from 'class-validator';

export class RefreshTokenDto {
  @ApiPropertyOptional({
    description:
      'Optional when the HttpOnly storepilot_rt cookie is sent with the request.',
  })
  @IsOptional()
  @IsString()
  refreshToken?: string;
}
