import { Decimal } from '@prisma/client/runtime/client';
import { PurchaseOrderStatus } from '../generated/prisma/enums';

export const PurchaseDecimal = Decimal.clone({ precision: 30 });

export function purchaseTotals(
  items: Array<{
    quantity: number;
    receivedQuantity: number;
    unitCost: Decimal;
  }>,
  status?: PurchaseOrderStatus,
) {
  return {
    remainingQuantity:
      status === PurchaseOrderStatus.CANCELLED
        ? 0
        : items.reduce(
            (total, item) => total + item.quantity - item.receivedQuantity,
            0,
          ),
    totalAmount: items
      .reduce(
        (total, item) =>
          total.plus(new PurchaseDecimal(item.unitCost).times(item.quantity)),
        new PurchaseDecimal(0),
      )
      .toFixed(2),
  };
}
