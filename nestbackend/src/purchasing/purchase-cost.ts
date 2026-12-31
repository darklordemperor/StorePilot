import { Decimal } from '@prisma/client/runtime/client';
import { type TransactionClient } from '../inventory/inventory-domain.service';
import { PurchaseDecimal } from './purchase-totals';

export function weightedCost(
  currentOnHand: number,
  currentCost: Decimal,
  unitCost: Decimal,
  quantity: number,
) {
  const nextCost =
    currentOnHand <= 0
      ? unitCost.toDecimalPlaces(2, Decimal.ROUND_HALF_UP)
      : currentCost
          .times(currentOnHand)
          .plus(unitCost.times(quantity))
          .dividedBy(currentOnHand + quantity)
          .toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
  return nextCost.toFixed(2);
}

export async function updateWeightedAverageCosts(
  tx: TransactionClient,
  orderLines: Array<{ productId: string; unitCost: Decimal }>,
  receivedItems: Array<{ productId: string; quantity: number }>,
) {
  if (
    !tx.inventoryStock?.aggregate ||
    !tx.product?.findUnique ||
    !tx.product?.update
  ) {
    return;
  }
  const costByProduct = new Map(
    orderLines.map((line) => [
      line.productId,
      new PurchaseDecimal(line.unitCost),
    ]),
  );
  for (const { productId, quantity } of receivedItems) {
    const unitCost = costByProduct.get(productId);
    if (!unitCost || quantity <= 0) continue;
    const [stockSum, product] = await Promise.all([
      tx.inventoryStock.aggregate({
        where: { productId },
        _sum: { quantity: true },
      }),
      tx.product.findUnique({
        where: { id: productId },
        select: { cost: true },
      }),
    ]);
    const currentOnHand = Math.max(stockSum._sum.quantity ?? 0, 0);
    const currentCost = new PurchaseDecimal(product?.cost ?? 0);

    await tx.product.update({
      where: { id: productId },
      data: {
        cost: weightedCost(currentOnHand, currentCost, unitCost, quantity),
      },
    });
  }
}
