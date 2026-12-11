import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString } from 'class-validator';
import { StoreOptionalFieldsDto } from './create-store.dto';

export class UpdateStoreDto extends StoreOptionalFieldsDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  name?: string;
}
