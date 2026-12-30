import {
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnModuleDestroy,
} from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';

@Injectable()
export class OutboxService implements OnApplicationBootstrap, OnModuleDestroy {
  private timer?: NodeJS.Timeout;
  private active?: Promise<void>;
  private stopped = false;
  private errors = 0;
  constructor(private readonly db: PrismaService) {}
  onApplicationBootstrap() {
    const enabled =
      process.env.OUTBOX_ENABLED ?? process.env.JOB_PROCESSING_ENABLED;
    if (enabled === 'true' || (!enabled && process.env.NODE_ENV !== 'test'))
      this.schedule(0);
  }
  private schedule(wait: number) {
    if (this.stopped) return;
    this.timer = setTimeout(() => {
      this.active = this.poll();
    }, wait);
    this.timer.unref();
  }
  private async poll() {
    try {
      const [row] = await this.db.$queryRaw<
        { count: number }[]
      >`SELECT dispatch_domain_events(1000) AS count`;
      this.errors = 0;
      this.schedule(row.count ? 5 : 200);
    } catch {
      if (!this.errors) Logger.warn('Outbox dispatch paused', 'OutboxService');
      this.schedule(
        Math.min(10000, 250 * 2 ** Math.min(++this.errors, 6)) +
          Math.random() * 200,
      );
    }
  }
  async onModuleDestroy() {
    this.stopped = true;
    clearTimeout(this.timer);
    await this.active;
  }
  async snapshot() {
    const [values] = await this.db.$queryRaw<
      Record<string, number>[]
    >`SELECT count(*) FILTER(WHERE NOT dead)::int pending,
 count(*) FILTER(WHERE dead)::int dead,
 coalesce(extract(epoch from now()-min(created)),0)::float8 oldest_seconds
 FROM "DomainEvent" WHERE delivered IS NULL`;
    return values;
  }
}
