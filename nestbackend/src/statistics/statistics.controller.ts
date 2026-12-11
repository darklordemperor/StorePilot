import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import {
  CurrentUser,
  type CurrentUser as CurrentUserType,
} from '../auth/current-user.decorator';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { resolveTenantStoreId } from '../common/tenant-scope';
import { BranchPerformanceQueryDto } from './dto/branch-performance-query.dto';
import { StatisticsQueryDto } from './dto/statistics-query.dto';
import { StatisticsService } from './statistics.service';

@ApiTags('statistics')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('statistics')
export class StatisticsController {
  constructor(private readonly statisticsService: StatisticsService) {}

  @Get('alerts')
  alerts(
    @Query('storeId') storeId: string | undefined,
    @CurrentUser() user: CurrentUserType,
  ) {
    return this.statisticsService.operationalAlerts(
      resolveTenantStoreId(user, storeId),
    );
  }

  @Get('executive-summary')
  executiveSummary(
    @Query('storeId') storeId: string | undefined,
    @CurrentUser() user: CurrentUserType,
  ) {
    return this.statisticsService.executiveSummary(
      resolveTenantStoreId(user, storeId),
    );
  }

  @Get('consolidated-pnl')
  consolidatedPnl(
    @Query('baseCurrency') baseCurrency: string | undefined,
    @Query('storeId') storeId: string | undefined,
    @CurrentUser() user: CurrentUserType,
  ) {
    return this.statisticsService.consolidatedPnl(
      baseCurrency,
      resolveTenantStoreId(user, storeId),
    );
  }

  @Get('branch-performance')
  branchPerformance(
    @Query() query: BranchPerformanceQueryDto,
    @CurrentUser() user: CurrentUserType,
  ) {
    return this.statisticsService.branchPerformance({
      ...query,
      storeId: resolveTenantStoreId(user, query.storeId),
    });
  }

  @Get()
  findAll(@Query() query: StatisticsQueryDto) {
    return this.statisticsService.findAll(query);
  }
}
