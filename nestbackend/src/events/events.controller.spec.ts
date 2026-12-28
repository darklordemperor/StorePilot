import { NEVER } from 'rxjs';
import { Role } from '../generated/prisma/enums';
import type { PrismaService } from '../prisma/prisma.service';
import { EventsController } from './events.controller';
import type { EventsService } from './events.service';

jest.mock('../prisma/prisma.service', () => ({ PrismaService: class {} }));

describe('SSE session boundary', () => {
  const scope = { role: Role.STAFF, storeId: 's1', branchId: 'b1' };
  const user = {
    ...scope,
    userId: 'u1',
    sessionId: 'family',
    email: 'staff@example.test',
  };
  const findFirst = jest.fn();
  const controller = new EventsController(
    { stream: () => NEVER } as unknown as EventsService,
    { refreshToken: { findFirst } } as unknown as PrismaService,
  );
  beforeEach(() => {
    jest.useFakeTimers();
    findFirst.mockReset();
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  it.each([
    ['unchanged', { user: scope }, false],
    ['role changed', { user: { ...scope, role: Role.OWNER } }, true],
    ['store changed', { user: { ...scope, storeId: 's2' } }, true],
    ['branch changed', { user: { ...scope, branchId: 'b2' } }, true],
    ['ended', null, true],
    ['unavailable', undefined, true],
  ] as const)('rechecks when %s', async (_, row, closed) => {
    if (row === undefined) findFirst.mockRejectedValue(new Error('offline'));
    else findFirst.mockResolvedValue(row);
    const subscription = controller.stream(user).subscribe();
    await jest.advanceTimersByTimeAsync(30000);
    expect(findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          userId: 'u1',
          familyId: 'family',
          revokedAt: null,
          user: { isBanned: false },
        }) as unknown,
      }),
    );
    expect(subscription.closed).toBe(closed);
    subscription.unsubscribe();
  });
});
