import type { Prisma } from '../generated/prisma/client';

// Lock the promo before checking its limit, so each sale sees the current usedCount.
export async function lockPromoCode(
  tx: Prisma.TransactionClient,
  storeId: string,
  code: string,
) {
  await tx.$queryRaw`
    SELECT "id" FROM "PromoCode"
    WHERE "storeId" = ${storeId} AND "code" = ${code} FOR UPDATE
  `;
}
