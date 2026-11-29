import type { Prisma } from '../generated/prisma/client';

// Hold the parent row until the status, items, stock and metrics commit together.
export async function lockSalesOrder(tx: Prisma.TransactionClient, id: string) {
  await tx.$queryRaw`
    SELECT "id" FROM "SalesOrder" WHERE "id" = ${id} FOR UPDATE
  `;
}

export async function lockSalesOrderForItem(
  tx: Prisma.TransactionClient,
  itemId: string,
) {
  await tx.$queryRaw`
    SELECT orders."id" FROM "SalesOrder" AS orders
    JOIN "SalesOrderItem" AS items ON items."salesOrderId" = orders."id"
    WHERE items."id" = ${itemId}
    FOR UPDATE OF orders
  `;
}
