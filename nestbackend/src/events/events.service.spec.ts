import { firstValueFrom, take, toArray } from 'rxjs';
import { CacheService } from '../common/scale/cache.service';
import { EventsService } from './events.service';

describe('EventsService', () => {
  it('filters emitted events by storeId, invalidates analytics cache, and streams all when unscoped', async () => {
    const cache = new CacheService();
    cache.set('stats:branch:store-1', { ok: true }, 10_000);
    const invalidateSpy = jest.spyOn(cache, 'invalidatePrefix');
    const service = new EventsService(cache);
    const scopedPromise = firstValueFrom(
      service.stream('store-1', 0).pipe(take(1)),
    );
    const allPromise = firstValueFrom(
      service.stream(undefined, 0).pipe(take(2), toArray()),
    );

    service.emit('store-2', 'LOW_STOCK', { sku: 'SKU-2' });
    service.emit('store-1', 'SALE_COMPLETED', { orderNumber: 'SO-1' });

    const scoped = await scopedPromise;
    const all = await allPromise;

    expect(scoped.type).toBe('SALE_COMPLETED');
    expect((scoped.data as { storeId: string }).storeId).toBe('store-1');
    expect(all).toHaveLength(2);
    expect(all[0].type).toBe('LOW_STOCK');
    expect(all[1].type).toBe('SALE_COMPLETED');
    expect(invalidateSpy).toHaveBeenCalledWith('stats:');
  });
});
