/** Fresh mocks per test. This only models callback invocation, never database rollback. */
export function transactionMock<T>(client: T) {
  return jest.fn((work: (tx: T) => unknown) => work(client));
}

export function staffFixture() {
  return {
    id: 'user-1',
    email: 'staff@storepilot.local',
    passwordHash:
      '$2a$12$Kw5V5q4k7tBvF4f1s6EzWeR2zRgrKcRGkN9AvZxse6V.CTaV87T7S',
    name: 'Store Staff',
    role: 'STAFF' as const,
    isBanned: false,
    storeId: null,
    branchId: null,
    createdAt: new Date('2026-06-06T00:00:00.000Z'),
    updatedAt: new Date('2026-06-06T00:00:00.000Z'),
  };
}
