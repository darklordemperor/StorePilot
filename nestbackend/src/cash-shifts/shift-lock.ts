import type { Prisma } from '../generated/prisma/client';

/**
 * Takes part in the branch's current shift until the transaction commits, and
 * returns the time to save. A closing shift waits for these transactions, so
 * their money is counted in it and not lost between two shifts. Call it before
 * locking stock, points or gift cards, so that waiting here cannot deadlock.
 */
export async function joinCashShift(
  tx: Prisma.TransactionClient,
  branchId: string,
) {
  await tx.$executeRaw`
    SELECT pg_advisory_xact_lock_shared(hashtextextended(${`cash-shift:${branchId}`}, 0))
  `;
  return new Date();
}

/** Waits for running sales of the branch, and holds new ones until commit. */
export async function lockCashShift(
  tx: Prisma.TransactionClient,
  branchId: string,
) {
  await tx.$executeRaw`
    SELECT pg_advisory_xact_lock(hashtextextended(${`cash-shift:${branchId}`}, 0))
  `;
  return new Date();
}
