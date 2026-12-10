import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { Roles } from '../auth/roles.decorator';
import { RolesGuard } from '../auth/roles.guard';
import { Role } from '../generated/prisma/enums';
import { ActivityQueryDto, ApiErrorLookupQueryDto } from './activity-query.dto';
import { ActivityService } from './activity.service';

@ApiTags('activity')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.OWNER)
@Controller('activity')
export class ActivityController {
  constructor(private readonly activity: ActivityService) {}

  @Get()
  @ApiOperation({ summary: 'Search business activity as an owner' })
  findAll(@Query() query: ActivityQueryDto) {
    return this.activity.findAll(query);
  }

  @Get('errors')
  @ApiOperation({
    summary: 'Inspect recent server API error log entries by X-Error-Id',
  })
  findApiErrors(@Query() query: ApiErrorLookupQueryDto) {
    return this.activity.findApiErrors(query);
  }
}
