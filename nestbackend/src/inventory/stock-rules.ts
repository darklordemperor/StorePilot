import { BadRequestException, ConflictException } from '@nestjs/common';
import { StockMovementType } from '../generated/prisma/enums';

export type StockCountSnapshot = {
  productId: string;
  expected: number;
  movementCount: number;
};

export function requireNonNegativeQuantity(quantity: number) {
  if (quantity < 0) {
    throw new BadRequestException('Movement quantity cannot be negative');
  }
}

function requirePositiveQuantity(quantity: number) {
  if (quantity <= 0)
    throw new BadRequestException(
      'Movement quantity must be greater than zero',
    );
}

export function requireMovementQuantity(
  type: StockMovementType,
  quantity: number,
) {
  if (type === StockMovementType.ADJUSTMENT)
    requireNonNegativeQuantity(quantity);
  else requirePositiveQuantity(quantity);
}

export function aggregateStockItems(
  items: Array<{ productId: string; quantity: number }>,
) {
  const quantities = new Map<string, number>();
  for (const { productId, quantity } of items) {
    requirePositiveQuantity(quantity);
    quantities.set(productId, (quantities.get(productId) ?? 0) + quantity);
  }

  // Take stock row locks in the same order for overlapping multi-product sales.
  return [...quantities].sort(([first], [second]) =>
    first.localeCompare(second),
  );
}

export function requireCurrentSnapshot(
  items: StockCountSnapshot[],
  snapshot: StockCountSnapshot[],
) {
  const current = new Map(snapshot.map((line) => [line.productId, line]));
  if (
    items.some(({ productId, expected, movementCount }) => {
      const now = current.get(productId);
      return now?.expected !== expected || now.movementCount !== movementCount;
    })
  ) {
    throw new ConflictException({
      code: 'STALE_STOCK_COUNT',
      message:
        'Stock changed after this count started. Request a recount before adjusting stock.',
    });
  }
}
