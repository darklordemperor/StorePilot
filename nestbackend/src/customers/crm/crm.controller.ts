import {
  BadRequestException,
  Controller,
  Get,
  Header,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiProperty,
  ApiPropertyOptional,
  ApiTags,
} from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import {
  CurrentUser,
  type CurrentUser as Actor,
} from '../../auth/current-user.decorator';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { Roles } from '../../auth/roles.decorator';
import { RolesGuard } from '../../auth/roles.guard';
import { PageQueryDto } from '../../common/dto/pagination-query.dto';
import { resolveTenantStoreId } from '../../common/tenant-scope';
import { Role } from '../../generated/prisma/enums';
import { PrismaService } from '../../prisma/prisma.service';
import { rfmDefaults } from '../../statistics/segments';
import { profile } from './profile';
import { readReport } from './reader';

class ProfileQuery {
  @ApiPropertyOptional() @IsOptional() @IsUUID() storeId?: string;
  @ApiProperty() @IsUUID() customerId!: string;
  @ApiPropertyOptional({ enum: [30, 90, 180, 365] })
  @IsOptional()
  @Type(() => Number)
  @IsIn([30, 90, 180, 365])
  days?: number;
}
class ReportQuery extends PageQueryDto {
  @ApiPropertyOptional() @IsOptional() @IsUUID() storeId?: string;
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;
  @ApiPropertyOptional({ enum: ['week', 'month'] })
  @IsOptional()
  @IsIn(['week', 'month'])
  unit?: 'week' | 'month';
  @ApiPropertyOptional()
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  cohort?: string;
  @ApiPropertyOptional({ minimum: 0, maximum: 5 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(5)
  column?: number;
  @ApiPropertyOptional({ minimum: 1, maximum: 55 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(55)
  idle?: number;
  @ApiPropertyOptional({ minimum: 2, maximum: 56 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(2)
  @Max(56)
  dormant?: number;
  @ApiPropertyOptional({ minimum: 1, maximum: 1000 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(1000)
  frequency?: number;
  @ApiPropertyOptional({ minimum: 0, maximum: 1000000000 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(1000000000)
  monetary?: number;
}
function scope(user: Actor, id?: string) {
  const storeId = resolveTenantStoreId(user, id);
  if (!storeId) throw new BadRequestException('Select a store');
  return storeId;
}
@ApiTags('crm')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.OWNER, Role.MANAGER)
@Controller('crm')
export class CrmController {
  constructor(private readonly db: PrismaService) {}
  @Get('profile')
  @Header('Cache-Control', 'private, no-store')
  @ApiOperation({
    summary:
      'Inspect one customer over closed store-local days and current point balance',
  })
  detail(@Query() q: ProfileQuery, @CurrentUser() actor: Actor) {
    const storeId = scope(actor, q.storeId);
    return this.db.$transaction(
      (tx) => profile(tx, storeId, q.customerId, q.days ?? 90),
      { isolationLevel: 'RepeatableRead' },
    );
  }
  @Post('snapshots')
  @ApiOperation({
    summary:
      'Save the current page of recomputed segment paths once per customer, cutoff and rule set',
  })
  async save(@Query() q: ReportQuery, @CurrentUser() actor: Actor) {
    const data = await this.report(q, actor);
    const policy = [
      q.idle ?? rfmDefaults.idle,
      q.dormant ?? rfmDefaults.dormant,
      q.frequency ?? rfmDefaults.frequency,
      q.monetary ?? rfmDefaults.monetary,
    ].join('/');
    return this.db.customerSegmentSnapshot.createMany({
      data: data.items.map((row) => ({
        customerId: row.id,
        until: data.until,
        policy,
        path: row.path,
      })),
      skipDuplicates: true,
    });
  }

  @Get('report')
  @Header('Cache-Control', 'private, no-store')
  @ApiOperation({
    summary:
      'Review six closed cohorts, segment changes and a page of ranked customers',
  })
  report(@Query() q: ReportQuery, @CurrentUser() actor: Actor) {
    const storeId = scope(actor, q.storeId);
    if (
      (q.idle ?? rfmDefaults.idle) >= (q.dormant ?? rfmDefaults.dormant) ||
      !!q.cohort !== (q.column !== undefined)
    )
      throw new BadRequestException('Invalid thresholds or cohort selection');
    return this.db.$transaction((tx) => readReport(tx, storeId, q), {
      isolationLevel: 'RepeatableRead',
      timeout: 30000,
    });
  }
}
