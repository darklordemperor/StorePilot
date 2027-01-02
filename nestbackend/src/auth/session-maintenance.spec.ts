import { pruneSessions } from './session-maintenance';
it('drains both queues and stops on short batches', async () => {
  const db = {
    $executeRaw: jest
      .fn()
      .mockResolvedValueOnce(0)
      .mockResolvedValueOnce(500)
      .mockResolvedValue(1),
  };
  await pruneSessions(db);
  expect(db.$executeRaw).toHaveBeenCalledTimes(4);
});
it('caps maintenance even during a backlog', async () => {
  const db = { $executeRaw: jest.fn().mockResolvedValue(500) };
  await pruneSessions(db);
  expect(db.$executeRaw).toHaveBeenCalledTimes(400);
});
