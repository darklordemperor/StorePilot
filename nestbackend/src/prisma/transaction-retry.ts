import { setTimeout as delay } from 'node:timers/promises';

const MAX_ATTEMPTS = 4;
/** PostgreSQL: serialization_failure and deadlock_detected. */
const RETRYABLE_CODES = new Set(['40001', '40P01']);

type DriverCause = { originalCode?: string; kind?: string };

/** True when PostgreSQL rolled the whole transaction back and running it again is safe. */
export function isTransactionConflict(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const { code, cause, meta } = error as {
    code?: unknown;
    cause?: DriverCause;
    meta?: { driverAdapterError?: { cause?: DriverCause } };
  };
  if (code === 'P2034') return true;
  // Model queries expose the driver error directly; raw queries wrap it in P2010.
  return [cause, meta?.driverAdapterError?.cause].some(
    (driver) =>
      driver?.kind === 'TransactionWriteConflict' ||
      RETRYABLE_CODES.has(driver?.originalCode ?? ''),
  );
}

export async function retryTransaction<T>(
  run: () => Promise<T>,
  onRetry?: (attempt: number) => void,
): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await run();
    } catch (error) {
      if (attempt >= MAX_ATTEMPTS || !isTransactionConflict(error)) throw error;
      onRetry?.(attempt);
      // The random part stops the same transactions from colliding again.
      await delay(20 * 2 ** attempt * (0.5 + Math.random()));
    }
  }
}
