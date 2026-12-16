import { Injectable, MessageEvent, Optional } from '@nestjs/common';
import { Observable, Subject, filter, map, merge, interval } from 'rxjs';
import { CacheService } from '../common/scale/cache.service';

export type StoreLiveEventType =
  | 'SALE_COMPLETED'
  | 'CASH_SHIFT_CLOSED'
  | 'LOW_STOCK'
  | 'TRANSFER_APPROVED'
  | 'HEARTBEAT';

export interface StoreLiveEvent {
  type: StoreLiveEventType;
  storeId: string;
  payload: Record<string, unknown>;
  timestamp: string;
}

@Injectable()
export class EventsService {
  private readonly subject = new Subject<StoreLiveEvent>();

  constructor(@Optional() private readonly cacheService?: CacheService) {}

  emit(
    storeId: string,
    type: Exclude<StoreLiveEventType, 'HEARTBEAT'>,
    payload: Record<string, unknown> = {},
  ) {
    this.cacheService?.invalidatePrefix('stats:');
    this.subject.next({
      type,
      storeId,
      payload,
      timestamp: new Date().toISOString(),
    });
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
