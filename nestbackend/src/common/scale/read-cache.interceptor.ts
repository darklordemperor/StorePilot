import type {
  CallHandler,
  ExecutionContext,
  NestInterceptor,
} from '@nestjs/common';
import { from, lastValueFrom, type Observable } from 'rxjs';
import type { Request } from 'express';
import type { CurrentUser } from '../../auth/current-user.decorator';
import { lifetimes } from './shared-cache';
import { CacheService } from './cache.service';

export class ReadCacheInterceptor implements NestInterceptor {
  constructor(private readonly cache: CacheService) {}
  intercept(context: ExecutionContext, next: CallHandler) {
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
