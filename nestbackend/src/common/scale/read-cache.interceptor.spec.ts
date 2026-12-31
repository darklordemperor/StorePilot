import 'reflect-metadata';
import { SSE_METADATA } from '@nestjs/common/constants';
import { lastValueFrom, of, type Observable, throwError } from 'rxjs';
import { ReadCacheInterceptor } from './read-cache.interceptor';

it('limits shared reads to scoped routes and invalidates only after a committed write', async () => {
  const shared = {
    read: jest.fn(
      (key: string, seconds: number, load: () => Promise<unknown>) => load(),
    ),
    invalidate: jest.fn(),
  };
  const req = {
    user: { storeId: 's', branchId: 'b', role: 'OWNER', userId: 'u' },
    path: '/api/products',
    originalUrl: '/api/products?page=2',
    method: 'GET',
  };
  const ctx = {
    getHandler: () => () => undefined,
    switchToHttp: () => ({ getRequest: () => req }),
  } as never;
  const interceptor = new ReadCacheInterceptor({ shared } as never);
  const call = (fail = false) =>
    lastValueFrom(
      interceptor.intercept(ctx, {
        handle: () =>
          fail ? throwError(() => new Error('rollback')) : of('ok'),
      } as never) as unknown as Observable<string>,
    );
  await expect(call()).resolves.toBe('ok');
  expect(shared.read.mock.calls[0].slice(0, 2)).toEqual([
    JSON.stringify(['s', 'b', 'OWNER', 'u', req.originalUrl]),
    60,
  ]);
  req.path = '/api/other';
  await call();
  req.method = 'HEAD';
  await call();
  expect(shared.read).toHaveBeenCalledTimes(1);
  req.method = 'POST';
  await expect(call(true)).rejects.toThrow('rollback');
  expect(shared.invalidate).not.toHaveBeenCalled();
  await call();
  expect(shared.invalidate).toHaveBeenCalledTimes(1);
});

it('passes both direct SSE items and nested workspace streams through uncached', async () => {
  const handler = () => undefined;
  Reflect.defineMetadata(SSE_METADATA, true, handler);
  const ctx = {
    getHandler: () => handler,
    switchToHttp: () => ({
      getRequest: () => ({ method: 'GET', path: '/api/events/stream' }),
    }),
  } as never;
  const interceptor = new ReadCacheInterceptor({} as never);
  const item = { data: 'cart resumed' };
  for (const value of [item, of(item)]) {
    const stream = interceptor.intercept(ctx, {
      handle: () => of(value),
    } as never);
    await expect(
      lastValueFrom(stream as unknown as Observable<unknown>),
    ).resolves.toEqual(item);
  }
});
