import {
  Controller,
  Delete,
  Get,
  NotFoundException,
  Optional,
  Param,
  Post,
  ServiceUnavailableException,
  UseGuards,
} from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { Roles } from '../auth/roles.decorator';
import { RolesGuard } from '../auth/roles.guard';
import { CacheService } from '../common/scale/cache.service';
import { JobQueueService } from '../common/scale/job-queue.service';
import { Role } from '../generated/prisma/enums';
import { PrismaService } from '../prisma/prisma.service';

@ApiTags('health')
@Controller('health')
export class HealthController {
  private probing?: Promise<void>;

  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly cache?: CacheService,
    @Optional() private readonly jobQueue?: JobQueueService,
  ) {}

  @SkipThrottle()
  @Get('live')
  live() {
    return { status: 'live' };
  }

  @SkipThrottle()
  @Get('ready')
  async ready() {
    // Share the database operation even when callers time out during an outage.
    this.probing ??= this.prisma.probeDatabase().finally(() => {
      this.probing = undefined;
    });
    let timer: NodeJS.Timeout | undefined;
    try {
      await Promise.race([
        this.probing,
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error('Probe timeout')), 1500);
        }),
      ]);
      return { status: 'ready' };
    } catch {
      throw new ServiceUnavailableException('Database unavailable');
    } finally {
      clearTimeout(timer);
    }
  }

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
      queue: await this.jobQueue?.stats(),
      timestamp: new Date().toISOString(),
    };
  }

  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.OWNER)
  @Get('system')
  @ApiOperation({
    summary: 'Owner-only system health, cache, and DLQ snapshot',
  })
  async systemStatus() {
    const base = await this.check();
    return {
      ...base,
      redisConfigured: Boolean(process.env.REDIS_URL),
      deadLetters: (await this.jobQueue?.getDeadLetters()) ?? [],
    };
  }

  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.OWNER)
  @Post('dlq/:id/retry')
  @ApiOperation({ summary: 'Re-enqueue a failed background job from the DLQ' })
  async retryDeadLetter(@Param('id') id: string) {
    const retried = (await this.jobQueue?.retryDeadLetter(id)) ?? false;
    if (!retried) {
      throw new NotFoundException(`Dead-letter job ${id} not found`);
    }
    return { retried: true, id };
  }

  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.OWNER)
  @Delete('dlq')
  @ApiOperation({ summary: 'Clear all dead-letter queue entries' })
  async clearDeadLetters() {
    return { cleared: (await this.jobQueue?.clearDeadLetters()) ?? 0 };
  }

  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.OWNER)
  @Post('cache/clear')
  @ApiOperation({ summary: 'Clear backend analytics cache' })
  clearCache() {
    this.cache?.clear();
    return { cleared: true };
  }
}
