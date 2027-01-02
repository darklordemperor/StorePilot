import { pruneSessions } from './session-maintenance';
it('drains both queues and stops on short batches', async () => {
  const db = {
    $executeRaw: jest
      .fn()
      .mockResolvedValueOnce(0)
      .mockResolvedValueOnce(500)
      .mockResolvedValue(1),
  };
  const pause = jest.fn().mockResolvedValue(undefined);
  await pruneSessions(db, pause);
  expect(pause).toHaveBeenCalledTimes(1);
  expect(db.$executeRaw).toHaveBeenCalledTimes(4);
});
it('caps maintenance even during a backlog', async () => {
  const db = { $executeRaw: jest.fn().mockResolvedValue(500) };
  const pause = jest.fn().mockResolvedValue(undefined);
  await pruneSessions(db, pause);
  expect(pause).toHaveBeenCalledTimes(199);
  expect(db.$executeRaw).toHaveBeenCalledTimes(400);
});
