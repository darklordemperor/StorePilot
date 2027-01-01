import { hashSync } from 'bcryptjs';
import { randomUUID } from 'node:crypto';

/** Fresh mocks per test. This only models callback invocation, never database rollback. */
export function transactionMock<T>(client: T) {
  return jest.fn((work: (tx: T) => unknown) => work(client));
}

export function staffFixture() {
  return {
    id: 'user-1',
    email: 'staff@storepilot.local',
    passwordHash: hashSync(randomUUID(), 4),
    name: 'Store Staff',
    role: 'STAFF' as const,
    isBanned: false,
    storeId: null,
    branchId: null,
    createdAt: new Date('2026-06-06T00:00:00.000Z'),
    updatedAt: new Date('2026-06-06T00:00:00.000Z'),
  };
}
