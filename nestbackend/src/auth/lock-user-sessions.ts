import type { Prisma } from '../generated/prisma/client';

/**
 * Renewing and ending the sessions of a user take turns. Without this, a tab
 * that renews while another tab's new token is not saved yet looks like token
 * theft, and a session renewed during a sign-out would stay open.
 */
export async function lockUserSessions(
  tx: Prisma.TransactionClient,
  userId: string,
) {
  await tx.$queryRaw`
    SELECT "id" FROM "User" WHERE "id" = ${userId} FOR NO KEY UPDATE
  `;
}
