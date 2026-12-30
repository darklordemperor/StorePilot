import { Idempotent } from '../../common/mutation-context';
import {
  BadRequestException,
  Body,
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
import { CrmService } from './crm.service';
import { CampaignDto, ContactDto, ConsentDto, ExpiryDto } from './market.dto';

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
  constructor(private readonly service: CrmService) {}
  @Get('campaigns')
  @Header('Cache-Control', 'private, no-store')
  campaigns(@Query() q: ReportQuery, @CurrentUser() actor: Actor) {
    const limit = q.limit ?? 10;
    return this.service.outcomes(
      scope(actor, q.storeId),
      q.offset ?? ((q.page ?? 1) - 1) * limit,
      limit,
    );
  }
  @Get('benefits')
  @Header('Cache-Control', 'private, no-store')
  benefits(@Query() q: ContactDto, @CurrentUser() actor: Actor) {
    return this.service.benefits(scope(actor, q.storeId), q.customerId);
  }
  @Idempotent('points.expire')
  @Post('expire')
  expire(@Body() q: ExpiryDto, @CurrentUser() actor: Actor) {
    return this.service.expire(
      scope(actor, q.storeId),
      q.customerId,
      q.expected,
      actor.userId,
    );
  }
  @Post('consent')
  consent(@Body() q: ConsentDto, @CurrentUser() actor: Actor) {
    return this.service.consent(
      scope(actor, q.storeId),
      q.customerId,
      q.enabled,
    );
  }
  @Post('preview')
  preview(@Body() q: CampaignDto, @CurrentUser() actor: Actor) {
    return this.service.campaign(
      { ...q, storeId: scope(actor, q.storeId) },
      false,
    );
  }
  @Idempotent('campaign.create')
  @Post('campaigns')
  campaign(@Body() q: CampaignDto, @CurrentUser() actor: Actor) {
    return this.service.campaign(
      { ...q, storeId: scope(actor, q.storeId) },
      true,
    );
  }
  @Get('profile')
  @Header('Cache-Control', 'private, no-store')
  @ApiOperation({
    summary:
      'Inspect one customer over closed store-local days and current point balance',
  })
  detail(@Query() q: ProfileQuery, @CurrentUser() actor: Actor) {
    return this.service.detail(q, scope(actor, q.storeId));
  }
  @Post('snapshots')
  @ApiOperation({
    summary:
      'Save the current page of recomputed segment paths once per customer, cutoff and rule set',
  })
  save(@Query() q: ReportQuery, @CurrentUser() actor: Actor) {
    return this.service.save(q, scope(actor, q.storeId));
  }

  @Get('report')
  @Header('Cache-Control', 'private, no-store')
  @ApiOperation({
    summary:
      'Review six closed cohorts, segment changes and a page of ranked customers',
  })
  report(@Query() q: ReportQuery, @CurrentUser() actor: Actor) {
    return this.service.report(q, scope(actor, q.storeId));
  }
}
