import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags, ApiOperation } from '@nestjs/swagger';
import { ForecastQuery } from './dto/forecast-query.dto';
import { RequireApiKeyScopes } from '../api-keys/api-key-scopes.decorator';
import {
  CurrentUser,
  type CurrentUser as CurrentUserType,
} from '../auth/current-user.decorator';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { Roles } from '../auth/roles.decorator';
import { RolesGuard } from '../auth/roles.guard';
import { resolveTenantStoreId } from '../common/tenant-scope';
import { Role } from '../generated/prisma/enums';
import { BranchPerformanceQueryDto } from './dto/branch-performance-query.dto';
import { StatisticsQueryDto } from './dto/statistics-query.dto';
import { TaxReportQueryDto } from './dto/tax-report-query.dto';
import { StatisticsService } from './statistics.service';
import { RefundDayQueryDto } from './dto/refund-day-query.dto';

@ApiTags('statistics')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('statistics')
export class StatisticsController {
  constructor(private readonly statisticsService: StatisticsService) {}

  @UseGuards(RolesGuard)
  @Roles(Role.OWNER, Role.MANAGER)
  @ApiOperation({
    summary: 'Branch sales and SKU forecasts with reorder and aging evidence',
  })
  @Get('forecast')
  forecast(
    @Query() query: ForecastQuery,
    @CurrentUser() user: CurrentUserType,
  ) {
    return this.statisticsService.forecast({
      ...query,
      storeId: resolveTenantStoreId(user, query.storeId),
    });
  }

  @UseGuards(RolesGuard)
  @Roles(Role.OWNER, Role.MANAGER)
  @Get('sales-trends')
  salesTrends(
    @Query() query: BranchPerformanceQueryDto,
    @CurrentUser() user: CurrentUserType,
  ) {
    return this.statisticsService.salesTrends({
      ...query,
      storeId: resolveTenantStoreId(user, query.storeId),
    });
  }

  @UseGuards(RolesGuard)
  @Roles(Role.OWNER, Role.MANAGER)
  @Get('refund-day')
  refundDay(
    @Query() query: RefundDayQueryDto,
    @CurrentUser() user: CurrentUserType,
  ) {
    return this.statisticsService.refundDay({
      ...query,
      storeId: resolveTenantStoreId(user, query.storeId),
    });
  }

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

  @UseGuards(RolesGuard)
  @Roles(Role.OWNER, Role.MANAGER)
  @Get('inventory-valuation')
  inventoryValuation(
    @Query('storeId') storeId: string | undefined,
    @Query('deadStockDays') deadStockDays: string | undefined,
    @CurrentUser() user: CurrentUserType,
  ) {
    return this.statisticsService.inventoryValuation(
      resolveTenantStoreId(user, storeId),
      deadStockDays ? Number(deadStockDays) : 30,
    );
  }

  @UseGuards(RolesGuard)
  @Roles(Role.OWNER, Role.MANAGER)
  @Get('staff-performance')
  staffPerformance(
    @Query('storeId') storeId: string | undefined,
    @Query('commissionRate') commissionRate: string | undefined,
    @Query('startDate') startDate: string | undefined,
    @Query('endDate') endDate: string | undefined,
    @CurrentUser() user: CurrentUserType,
  ) {
    return this.statisticsService.staffPerformance(
      resolveTenantStoreId(user, storeId),
      commissionRate ? Number(commissionRate) : 2,
      startDate,
      endDate,
    );
  }

  @UseGuards(RolesGuard)
  @Roles(Role.OWNER, Role.MANAGER)
  @Get('tax-report')
  taxReport(
    @Query() query: TaxReportQueryDto,
    @CurrentUser() user: CurrentUserType,
  ) {
    return this.statisticsService.taxReport({
      ...query,
      storeId: resolveTenantStoreId(user, query.storeId),
    });
  }

  @RequireApiKeyScopes('reports:read')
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
  findAll(
    @Query() query: StatisticsQueryDto,
    @CurrentUser() user: CurrentUserType,
  ) {
    return this.statisticsService.findAll({
      ...query,
      storeId: resolveTenantStoreId(user, query.storeId),
    });
  }
}
