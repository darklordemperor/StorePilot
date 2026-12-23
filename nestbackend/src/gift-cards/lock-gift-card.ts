import type { Prisma } from '../generated/prisma/client';

// Lock the card before reading its balance, so the new balance is never
// calculated from a value that another transaction is changing. NO KEY matters:
// an order that references the card holds a key lock on it, and a full
// FOR UPDATE would deadlock two sales paying with the same card.
export async function lockGiftCard(tx: Prisma.TransactionClient, id: string) {
  await tx.$queryRaw`
    SELECT "id" FROM "GiftCard" WHERE "id" = ${id} FOR NO KEY UPDATE
  `;
}

export async function lockGiftCardByCode(
  tx: Prisma.TransactionClient,
  storeId: string,
  code: string,
) {
  await tx.$queryRaw`
    SELECT "id" FROM "GiftCard"
    WHERE "storeId" = ${storeId} AND "code" = ${code} FOR NO KEY UPDATE
  `;
}
