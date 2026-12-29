import { routeName } from './tracing';
import { bodySize } from './payload';
import { Injectable, NestMiddleware } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import { MetricsService } from './metrics.service';

@Injectable()
export class MetricsMiddleware implements NestMiddleware {
  constructor(private readonly metricsService: MetricsService) {}

  use(req: Request, res: Response, next: NextFunction): void {
    if (req.path.includes('/metrics') || req.path.includes('/events/stream')) {
      next();
      return;
    }

    const startedAt = process.hrtime.bigint();
    res.on('finish', () => {
      const elapsedSec =
        Number(process.hrtime.bigint() - startedAt) / 1_000_000_000;
      const routePath = routeName(req);
      this.metricsService.recordHttpRequest(
        req.method,
        routePath,
        res.statusCode,
        elapsedSec,
        bodySize(res),
      );
    });

    next();
  }
}
