import 'reflect-metadata';
import { firstValueFrom, of, type Observable } from 'rxjs';
import { SharedCache, cacheLifetime } from './shared-cache';
import { ReadCacheInterceptor } from './read-cache.interceptor';

describe('shared reads', () => {
  const command = jest.fn<Promise<unknown>, [string[], number]>();
  const loader = jest.fn(() => Promise.resolve(4));
  beforeEach(() => {
    jest.clearAllMocks();
    command.mockReset().mockResolvedValue(null);
  });
  it('uses bounded jitter, checks the generation and releases failures', async () => {
    const cache = new SharedCache({ command } as never);
    command
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce('OK')
      .mockResolvedValueOnce('generation')
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce('OK')
      .mockResolvedValueOnce(1);
    expect(await cache.read('item', 5, loader)).toBe(4);
    expect(command.mock.calls.at(-1)?.[0]).toContain('generation');
    command.mockResolvedValueOnce('generation').mockResolvedValueOnce('7');
    expect(await cache.read('item', 5, loader)).toBe(7);
    command
      .mockResolvedValueOnce('generation')
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce('OK');
    await expect(
      cache.read('item', 5, () => Promise.reject(new Error('db'))),
    ).rejects.toThrow('db');
    expect(cacheLifetime(60, true)).toBeLessThanOrEqual(2000);
  });
  it('backs off on outages, retries dirty invalidation and never repeats the loader', async () => {
    const now = jest.spyOn(Date, 'now').mockReturnValue(100);
    try {
      const cache = new SharedCache({ command } as never);
      command.mockRejectedValueOnce(Error('down'));
      await cache.invalidate();
      await cache.read('item', 5, loader);
      now.mockReturnValue(800);
      command
        .mockResolvedValueOnce('OK')
        .mockRejectedValueOnce(Error('timeout'));
      await cache.read('item', 5, loader);
      expect(loader).toHaveBeenCalledTimes(2);
      expect(cache.counts.shared_errors).toBe(2);
    } finally {
      now.mockRestore();
    }
  });
  it('separates principals and only caches opted-in reads', async () => {
    const shared = {
      invalidate: jest.fn(),
      read: jest.fn(
        (_key: string, _ttl: number, load: () => Promise<unknown>) => load(),
      ),
    };
    const interceptor = new ReadCacheInterceptor({ shared } as never);
    const call = (path: string, method: string, userId: string) =>
      firstValueFrom(
        interceptor.intercept(
          {
            getHandler: () => () => undefined,
            switchToHttp: () => ({
              getRequest: () => ({
                path,
                method,
                user: { userId },
                originalUrl: path,
              }),
            }),
          } as never,
          { handle: () => of(2) } as never,
        ) as unknown as Observable<unknown>,
      );
    await call('/api/products', 'GET', 'a');
    await call('/api/products', 'GET', 'b');
    await call('/api/auth', 'GET', 'a');
    await call('/api/products', 'POST', 'a');
    expect(shared.invalidate).toHaveBeenCalledTimes(1);
    expect(shared.read).toHaveBeenCalledTimes(2);
    expect(shared.read.mock.calls[0][0]).not.toEqual(
      shared.read.mock.calls[1][0],
    );
  });
});
