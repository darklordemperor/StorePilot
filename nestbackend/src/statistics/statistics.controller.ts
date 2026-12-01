import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { BranchPerformanceQueryDto } from './dto/branch-performance-query.dto';
import { StatisticsQueryDto } from './dto/statistics-query.dto';
import { StatisticsService } from './statistics.service';

@ApiTags('statistics')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('statistics')
export class StatisticsController {
  constructor(private readonly statisticsService: StatisticsService) {}

  @Get('branch-performance')
  branchPerformance(@Query() query: BranchPerformanceQueryDto) {
    return this.statisticsService.branchPerformance(query);
  }

  @Get()
  findAll(@Query() query: StatisticsQueryDto) {
    return this.statisticsService.findAll(query);
  }
}
