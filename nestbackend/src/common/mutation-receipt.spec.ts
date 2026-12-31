import { randomUUID } from 'node:crypto';
import { INTERCEPTORS_METADATA } from '@nestjs/common/constants';
import type { NestInterceptor } from '@nestjs/common';
import { defer, lastValueFrom, of, type Observable } from 'rxjs';
import {
  Idempotent,
  isReplay,
  mutations,
  type Operation,
} from './mutation-context';
import { mutation } from './mutation-receipt';

const actor = {
  userId: 'u',
  storeId: 's',
  role: 'MANAGER',
  email: 'm@example.test',
};

it('scopes subscriptions to valid keys after authentication', async () => {
  @Idempotent('checkout')
  class Route {}
  const [guard] = Reflect.getMetadata(
    INTERCEPTORS_METADATA,
    Route,
  ) as NestInterceptor[];
  const call = (key: string, user?: typeof actor) =>
    guard.intercept(
      {
        switchToHttp: () => ({
          getRequest: () => ({
            headers: { 'idempotency-key': key },
            user,
            params: {},
          }),
        }),
      } as never,
      { handle: () => defer(() => of(mutations.getStore()?.key)) } as never,
    ) as unknown as Observable<string>;
  expect(() => call(' ', actor)).toThrow('Invalid');
  expect(() => call('key')).toThrow('Unauthorized');
  await expect(lastValueFrom(call('key', actor))).resolves.toBe('key');
  expect(mutations.getStore()).toBeUndefined();
});

const operations: Operation[] = [
  'card.adjust',
  'points.adjust',
  'refund',
  'receipt',
  'shift.close',
  'transfer.create',
  'transfer.approve',
  'checkout',
];
it.each(operations)(
  'restores %s once, verifies scope and rejects payload drift',
  async (operation) => {
    const env = process.env;
    process.env = { ...env, JWT_KEYS: '', JWT_SECRET: randomUUID() };
    try {
      const lookup = {
        findUnique: jest.fn().mockResolvedValue({
          storeId: 's',
          branch: { storeId: 's', id: 'b' },
          sourceBranch: { storeId: 's' },
        }),
        findFirstOrThrow: jest
          .fn()
          .mockResolvedValue(
            operation === 'card.adjust'
              ? { code: 'latest' }
              : { receiptToken: 'current' },
          ),
      };
      let prior: { digest: string; response: string } | undefined;
      const tx = {
        giftCard: lookup,
        customer: lookup,
        salesOrder: lookup,
        purchaseOrder: lookup,
        cashShift: lookup,
        branch: lookup,
        stockTransfer: lookup,
        $executeRaw: (
          sql: TemplateStringsArray,
          scope: string,
          digest: string,
          response: string,
        ) => {
          if (sql[0].includes('INSERT')) prior = { digest, response };
        },
        $queryRaw: () => (prior ? [prior] : []),
      };
      const db = {
        $transaction: (fn: (client: typeof tx) => unknown) => fn(tx),
      };
      const write = jest.fn().mockResolvedValue({
        id: 'o',
        salesOrder: { id: 'o' },
        code: 'old',
        passwordHash: 'private',
      });
      const state = {
        operation,
        key: 'k',
        actor,
        id: 'o',
        body: { items: [1] },
        replay: false,
      };
      await mutations.run(state, async () => {
        const send = () => mutation(db as never, write);
        await send();
        expect(isReplay()).toBe(false);
        const replay = await send();
        expect(isReplay()).toBe(true);
        expect(replay).not.toHaveProperty('passwordHash');
        if (operation === 'card.adjust')
          expect(replay).toHaveProperty('code', 'latest');
        if (operation === 'checkout')
          expect(replay).toHaveProperty('salesOrder.receiptToken', 'current');
        state.body.items.push(2);
        await expect(send()).rejects.toThrow('Key already used');
        expect(write).toHaveBeenCalledTimes(1);
      });
    } finally {
      process.env = env;
    }
  },
);
