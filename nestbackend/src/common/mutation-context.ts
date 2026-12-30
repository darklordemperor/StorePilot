import { AsyncLocalStorage } from 'node:async_hooks';
import {
  applyDecorators,
  BadRequestException,
  UseInterceptors,
  UnauthorizedException,
  type ExecutionContext,
  type CallHandler,
  type NestInterceptor,
} from '@nestjs/common';
import { ApiHeader } from '@nestjs/swagger';
import { Observable } from 'rxjs';
import type { CurrentUser } from '../auth/current-user.decorator';

export type Operation =
  | 'checkout'
  | 'refund'
  | 'receipt'
  | 'transfer.create'
  | 'transfer.approve'
  | 'transfer.receive'
  | 'transfer.cancel'
  | 'card.issue'
  | 'card.redeem'
  | 'card.adjust'
  | 'card.topUp'
  | 'card.status'
  | 'points.adjust'
  | 'points.expire'
  | 'shift.close'
  | 'campaign.create';

export interface MutationContext {
  operation: Operation;
  key: string;
  actor: CurrentUser;
  id: string;
  body: Record<string, unknown>;
  replay: boolean;
}
export const mutations = new AsyncLocalStorage<MutationContext>();

// Guards run first. The actual lookup happens inside the service transaction,
// after Nest pipes and controller checks. Never cache a guard or validation result.
class MutationInterceptor implements NestInterceptor {
  constructor(private readonly operation: Operation) {}
  intercept(context: ExecutionContext, next: CallHandler) {
    const req = context.switchToHttp().getRequest<{
      headers: Record<string, unknown>;
      user?: CurrentUser;
      params: { id?: string };
      body?: Record<string, unknown>;
    }>();
    const key = req.headers['idempotency-key'];
    if (key === undefined) return next.handle();
    if (typeof key !== 'string' || !/^[-A-Za-z0-9._:]{1,128}$/.test(key))
      throw new BadRequestException('Invalid Idempotency-Key');
    if (!req.user?.userId) throw new UnauthorizedException();
    const state: MutationContext = {
      operation: this.operation,
      key,
      actor: req.user,
      id: req.params.id ?? '',
      body: req.body ?? {},
      replay: false,
    };
    // Nest and the workspace resolve separate RxJS installations. Bridge the public Observable interface only.
    return new Observable((subscriber) =>
      mutations.run(state, () =>
        next.handle().subscribe({
          next: (value) => subscriber.next(value),
          error: (e: unknown) => subscriber.error(e),
          complete: () => subscriber.complete(),
        }),
      ),
    ) as unknown as ReturnType<CallHandler['handle']>;
  }
}

export const Idempotent = (operation: Operation) =>
  applyDecorators(
    ApiHeader({
      name: 'Idempotency-Key',
      required: false,
      description:
        'Reuse this opaque key with the same request for up to 24 hours. A changed payload returns 409.',
      schema: { type: 'string', pattern: '^[-A-Za-z0-9._:]{1,128}$' },
    }),
    UseInterceptors(new MutationInterceptor(operation)),
  );

export function isReplay() {
  return mutations.getStore()?.replay === true;
}
