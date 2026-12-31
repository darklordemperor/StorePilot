import { BadRequestException } from '@nestjs/common';
import {
  StockMovementReason,
  StockMovementType,
} from '../generated/prisma/enums';
import type {
  TransactionClient,
  RecordMovementInput,
} from './inventory-domain.service';
import type { StockCountSnapshot } from './stock-rules';

/** Checks why stock leaves without a sale, and keeps what it cost. */
export async function describeLoss(
  tx: TransactionClient,
  { type, reason, productId, supplierId }: RecordMovementInput,
) {
  if (reason && type !== StockMovementType.OUT) {
    throw new BadRequestException(
      'A reason can only be given for stock that goes out',
    );
  }
  if ((reason === StockMovementReason.SUPPLIER_RETURN) !== !!supplierId) {
    throw new BadRequestException(
      'Choose a supplier for goods that go back to one, and only for those',
    );
  }
  if (!reason) return {};
  const { cost, storeId } = await tx.product.findUniqueOrThrow({
    where: { id: productId },
    select: { cost: true, storeId: true },
  });
  if (supplierId) {
    const supplier = await tx.supplier.findFirst({
      where: { id: supplierId, storeId, archivedAt: null },
      select: { id: true },
    });
    if (!supplier) {
      throw new BadRequestException(
        'Choose an active supplier of the product’s store',
      );
    }
  }
  return { reason, unitCost: cost, supplierId };
}

export async function requireAdjustableBalance(
  tx: TransactionClient,
  id: string,
) {
  const { branchId, productId } = await tx.inventoryStock.findUniqueOrThrow({
    where: { id },
    select: { branchId: true, productId: true },
  });
  await requireAvailableTargets(tx, branchId, [productId]);
  return { branchId, productId };
}

export async function requireAvailableTargets(
  tx: TransactionClient,
  branchId: string,
  productIds: string[],
) {
  // Shared row locks prevent archival from interleaving with an active stock write.
  const branches = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT "id" FROM "Branch"
      WHERE "id" = ${branchId} AND "archivedAt" IS NULL FOR SHARE
    `;
  if (branches.length === 0) {
    throw new BadRequestException(
      'Stock requires an existing, non-archived branch',
    );
  }

  const products = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT "id" FROM "Product"
      WHERE "id" = ANY(${productIds}::text[]) AND "archivedAt" IS NULL
      ORDER BY "id" FOR SHARE
    `;
  if (products.length !== productIds.length) {
    throw new BadRequestException(
      'Stock requires existing, non-archived products',
    );
  }
}

export async function readStockSnapshot(
  tx: TransactionClient,
  branchId: string,
  productIds: string[],
): Promise<StockCountSnapshot[]> {
  // A brief branch lock waits for pending stock writes and prevents new writes until the snapshot commits.
  const [branch] = await tx.$queryRaw<Array<{ storeId: string }>>`
      SELECT "storeId" FROM "Branch" WHERE "id" = ${branchId} AND "archivedAt" IS NULL FOR NO KEY UPDATE
    `;
  if (!branch) throw new BadRequestException('Choose an active branch');

  const products = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT "id" FROM "Product"
      WHERE "id" = ANY(${productIds}::text[]) AND "storeId" = ${branch.storeId} AND "archivedAt" IS NULL
      ORDER BY "id" FOR SHARE
    `;
  if (products.length !== productIds.length) {
    throw new BadRequestException(
      'Choose non-archived products from the branch store',
    );
  }

  const where = { branchId, productId: { in: productIds } };
  const balances = await tx.inventoryStock.findMany({
    where,
    select: { productId: true, quantity: true },
  });
  const movements = await tx.stockMovement.groupBy({
    by: ['productId'],
    where,
    _count: { _all: true },
  });
  const balanceByProduct = new Map(
    balances.map(({ productId, quantity }) => [productId, quantity]),
  );
  const movementsByProduct = new Map(
    movements.map(({ productId, _count }) => [productId, _count._all]),
  );
  return products.map(({ id }) => ({
    productId: id,
    expected: balanceByProduct.get(id) ?? 0,
    movementCount: movementsByProduct.get(id) ?? 0,
  }));
}
