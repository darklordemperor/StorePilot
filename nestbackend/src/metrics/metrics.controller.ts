import { metricsCircuit } from '../common/scale/resilience';
import {
  ServiceUnavailableException,
  Body,
  Post,
  HttpCode,
  Controller,
  Get,
  Headers,
  Res,
  UnauthorizedException,
} from '@nestjs/common';
import { ApiExcludeEndpoint, ApiOperation, ApiTags } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import type { Response } from 'express';
import { MetricsService } from './metrics.service';

@ApiTags('metrics')
@Controller('metrics')
export class MetricsController {
  constructor(private readonly metricsService: MetricsService) {}

  @Post('rum')
  @ApiExcludeEndpoint()
  @HttpCode(204)
  record(@Body() body: unknown, @Headers('content-length') length: string) {
    this.metricsService.browser.record(body, Number(length));
  }

  @SkipThrottle()
  @Get()
  @ApiOperation({
    summary: 'Expose Prometheus metrics for scraping (optionally token-gated)',
  })
  async getMetrics(
    @Headers('authorization') authorization: string | undefined,
    @Res() res: Response,
  ): Promise<void> {
    const requiredToken = process.env.METRICS_TOKEN?.trim();
    if (requiredToken && authorization !== `Bearer ${requiredToken}`) {
      throw new UnauthorizedException('Invalid metrics token');
    }

    let timer: NodeJS.Timeout | undefined;
    const body = await Promise.race([
      metricsCircuit.run(() => this.metricsService.scrape()),
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new ServiceUnavailableException('Metrics timeout')),
          2000,
        );
      }),
    ])
      .catch(() => {
        throw new ServiceUnavailableException('Metrics unavailable');
      })
      .finally(() => clearTimeout(timer));
    res.setHeader('Content-Type', this.metricsService.contentType());
    res.send(body);
  }
}
