import { isTransactionConflict, retryTransaction } from './transaction-retry';

const deadlock = Object.assign(new Error('deadlock detected'), {
  cause: { originalCode: '40P01', kind: 'postgres' },
});

describe('Transaction retry', () => {
  it('recognises every form in which Prisma reports a conflict', () => {
    expect(isTransactionConflict(deadlock)).toBe(true);
    expect(isTransactionConflict({ code: 'P2034' })).toBe(true);
    expect(
      isTransactionConflict({
        code: 'P2010',
        meta: { driverAdapterError: { cause: { originalCode: '40P01' } } },
      }),
    ).toBe(true);
    expect(
      isTransactionConflict({ cause: { kind: 'TransactionWriteConflict' } }),
    ).toBe(true);
    expect(isTransactionConflict({ code: 'P2002' })).toBe(false);
    expect(isTransactionConflict(null)).toBe(false);
  });

  it('runs the transaction again and reports each retry', async () => {
    const run = jest.fn().mockRejectedValueOnce(deadlock).mockResolvedValue(1);
    const onRetry = jest.fn();
    await expect(retryTransaction(run, onRetry)).resolves.toBe(1);
    expect(onRetry.mock.calls).toEqual([[1]]);
  });

  it('gives up after four attempts and never retries other errors', async () => {
    const stuck = jest.fn().mockRejectedValue(deadlock);
    await expect(retryTransaction(stuck)).rejects.toBe(deadlock);
    expect(stuck).toHaveBeenCalledTimes(4);
    const failing = jest.fn().mockRejectedValue(new Error('no stock'));
    await expect(retryTransaction(failing)).rejects.toThrow('no stock');
    expect(failing).toHaveBeenCalledTimes(1);
  });
});
