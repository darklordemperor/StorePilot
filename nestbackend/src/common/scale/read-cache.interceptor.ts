import type {
  CallHandler,
  ExecutionContext,
  NestInterceptor,
} from '@nestjs/common';
import { SSE_METADATA } from '@nestjs/common/constants';
import {
  from,
  isObservable,
  lastValueFrom,
  mergeMap,
  of,
  type Observable,
} from 'rxjs';
import type { Request } from 'express';
import type { CurrentUser } from '../../auth/current-user.decorator';
import { lifetimes } from './shared-cache';
import { CacheService } from './cache.service';

export class ReadCacheInterceptor implements NestInterceptor {
  constructor(private readonly cache: CacheService) {}
  intercept(context: ExecutionContext, next: CallHandler) {
    if (Reflect.getMetadata(SSE_METADATA, context.getHandler())) {
      // Nest checks instanceof Observable. With separate workspace copies of
      // RxJS the controller stream can arrive as one item. Keep it live.
      const source = next.handle() as unknown as Observable<unknown>;
      return source.pipe(
        mergeMap((value) => (isObservable(value) ? value : of(value))),
      ) as unknown as ReturnType<CallHandler['handle']>;
    }
    const req = context
      .switchToHttp()
      .getRequest<Request & { user?: CurrentUser }>();
    const user = req.user;
    const shared = this.cache.shared;
    if (!shared || !user) return next.handle();
    const path = req.path.replace(/^\/api\//, '');
    const ttl = Object.hasOwn(lifetimes, path) ? lifetimes[path] : 0;
    const read = req.method === 'GET';
    if (read ? !ttl : !['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method))
      return next.handle();
    const invoke = () =>
      lastValueFrom(next.handle() as unknown as Observable<unknown>);
    const key = JSON.stringify([
      user.storeId,
      user.branchId,
      user.role,
      user.userId,
      req.originalUrl,
    ]);
    const result = read
      ? shared.read(key, ttl, invoke)
      : invoke().then(async (value) => {
          await shared.invalidate();
          return value;
        });
    return from(result) as unknown as ReturnType<CallHandler['handle']>;
  }
}
