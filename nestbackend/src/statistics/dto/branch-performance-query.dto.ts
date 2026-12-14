import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsDateString, IsOptional, IsUUID, Matches } from 'class-validator';

export class BranchPerformanceQueryDto {
  @ApiProperty({
    format: 'date',
    description:
      'First day in the store timezone (default Asia/Bangkok), inclusive.',
  })
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  @IsDateString({ strict: true })
  startDate!: string;

  @ApiProperty({
    format: 'date',
    description:
      'Last day in the store timezone (default Asia/Bangkok), inclusive.',
  })
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  @IsDateString({ strict: true })
  endDate!: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  storeId?: string;
}
