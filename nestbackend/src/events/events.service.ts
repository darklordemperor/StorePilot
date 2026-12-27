import { randomUUID } from 'node:crypto';
import {
  Injectable,
  Logger,
  MessageEvent,
  OnModuleDestroy,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import { Observable, Subject, filter, map, merge, interval } from 'rxjs';
import { CacheService } from '../common/scale/cache.service';
import { RedisMiniClient } from '../common/scale/redis-client';
import { RedisSubscriber } from '../common/scale/redis-subscriber';

const EVENTS_CHANNEL = 'storepilot:events';

export type StoreLiveEventType =
  | 'SALE_COMPLETED'
  | 'CASH_SHIFT_CLOSED'
  | 'CASH_SHIFT_REVIEWED'
  | 'LOW_STOCK'
  | 'HELD_CARTS_CHANGED'
  | 'TRANSFER_APPROVED'
  | 'HEARTBEAT';

export interface StoreLiveEvent {
  type: StoreLiveEventType;
  storeId: string;
  payload: Record<string, unknown>;
  timestamp: string;
}

@Injectable()
export class EventsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(EventsService.name);
  private readonly subject = new Subject<StoreLiveEvent>();
  private readonly serverId = randomUUID();
  private publisher: RedisMiniClient | null = null;
  private subscriber: RedisSubscriber | null = null;

  constructor(@Optional() private readonly cacheService?: CacheService) {}

  onModuleInit() {
    const redisUrl = process.env.REDIS_URL?.trim();
    if (redisUrl && process.env.NODE_ENV !== 'test') {
      this.shareThrough(redisUrl);
    }
  }

  onModuleDestroy() {
    this.subscriber?.close();
  }

  /** Exchanges events with the other servers. Without Redis they stay in this process. */
  shareThrough(redisUrl: string) {
    this.publisher = new RedisMiniClient(redisUrl);
    this.subscriber = new RedisSubscriber(redisUrl, EVENTS_CHANNEL, {
      onMessage: (message) => this.receive(message),
      onStatus: (error) => {
        if (error) {
          this.logger.warn(
            `Live events from other servers are paused: ${error.message}`,
          );
        } else {
          this.logger.log('Sharing live events with other servers');
        }
      },
    });
    this.subscriber.open();
  }

  emit(
    storeId: string,
    type: Exclude<StoreLiveEventType, 'HEARTBEAT'>,
    payload: Record<string, unknown> = {},
  ) {
    this.cacheService?.invalidatePrefix('stats:');
    const event: StoreLiveEvent = {
      type,
      storeId,
      payload,
      timestamp: new Date().toISOString(),
    };
    this.subject.next(event);
    void this.publish(event);
  }

  private async publish(event: StoreLiveEvent) {
    if (!this.publisher) return;
    try {
      // Browsers reload on this event, so old statistics must be gone first.
      await this.cacheService?.whenInvalidated();
      await this.publisher.command([
        'PUBLISH',
        EVENTS_CHANNEL,
        JSON.stringify({ from: this.serverId, event }),
      ]);
    } catch (error) {
      this.logger.debug(`Could not share a live event: ${String(error)}`);
    }
  }

  private receive(message: string) {
    try {
      const { from, event } = JSON.parse(message) as {
        from: string;
        event: StoreLiveEvent;
      };
      if (from === this.serverId) return;
      this.cacheService?.invalidateLocal('stats:');
      this.subject.next(event);
    } catch (error) {
      this.logger.warn(`Ignored an unreadable live event: ${String(error)}`);
    }
  }

  stream(storeId?: string, heartbeatMs = 25_000): Observable<MessageEvent> {
    const events$ = this.subject.asObservable().pipe(
      filter((event) => !storeId || event.storeId === storeId),
      map((event): MessageEvent => ({ type: event.type, data: event })),
    );
    if (heartbeatMs <= 0) {
      return events$;
    }
    const heartbeat$ = interval(heartbeatMs).pipe(
      map(
        (): MessageEvent => ({
          type: 'HEARTBEAT',
          data: { type: 'HEARTBEAT', timestamp: new Date().toISOString() },
        }),
      ),
    );
    return merge(events$, heartbeat$);
  }
}
