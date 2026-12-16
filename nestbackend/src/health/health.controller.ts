import { Controller, Get, Optional } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { CacheService } from '../common/scale/cache.service';
import { JobQueueService } from '../common/scale/job-queue.service';
import { PrismaService } from '../prisma/prisma.service';

@ApiTags('health')
@Controller('health')
export class HealthController {
  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly cache?: CacheService,
    @Optional() private readonly jobQueue?: JobQueueService,
  ) {}

  @Get()
  async check() {
    const startedAt = Date.now();
    await this.prisma.$queryRaw`SELECT 1`;

    return {
      status: 'ok',
      database: 'ok',
      uptime: process.uptime(),
      responseTimeMs: Date.now() - startedAt,
      memoryRssMb: Math.round(process.memoryUsage().rss / (1024 * 1024)),
      nodeVersion: process.version,
      cache: this.cache?.stats(),
      queue: this.jobQueue?.stats(),
      timestamp: new Date().toISOString(),
    };
  }
}
