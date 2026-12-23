import type { Prisma } from '../generated/prisma/client';

// Gives back the use a draft claimed, when the draft never becomes a sale.
export async function releasePromoCode(
  tx: Prisma.TransactionClient,
  promoCodeId: string | null,
) {
  if (!promoCodeId) return;
  await tx.promoCode.updateMany({
    where: { id: promoCodeId, usedCount: { gt: 0 } },
    data: { usedCount: { decrement: 1 } },
  });
}
