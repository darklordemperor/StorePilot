import type { Prisma } from '../generated/prisma/client';

// Points are a ledger with no balance row, so the customer row is the lock for
// spending them. NO KEY still lets other sales reference the same customer.
export async function lockCustomerPoints(
  tx: Prisma.TransactionClient,
  customerId: string,
) {
  await tx.$queryRaw`
    SELECT "id" FROM "Customer" WHERE "id" = ${customerId} FOR NO KEY UPDATE
  `;
}
