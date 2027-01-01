import { BadRequestException, Injectable, Optional } from '@nestjs/common';
import { PUBLIC_USER_SELECT } from '../common/constants/prisma-selects';
import type { Prisma } from '../generated/prisma/client';
import {
  StockMovementReason,
  StockMovementType,
} from '../generated/prisma/enums';
import { PrismaService } from '../prisma/prisma.service';
import { LowStockService } from './low-stock.service';
import {
  aggregateStockItems,
  requireCurrentSnapshot,
  requireMovementQuantity,
  requireNonNegativeQuantity,
  type StockCountSnapshot,
} from './stock-rules';
import {
  describeLoss,
  requireAdjustableBalance,
  requireAvailableTargets,
  readStockSnapshot,
} from './stock-reads';

export type TransactionClient = Parameters<
  Parameters<PrismaService['$transaction']>[0]
>[0];

export type RecordMovementInput = {
  type: StockMovementType;
  quantity: number;
  productId: string;
  branchId: string;
  userId?: string | null;
  salesOrderId?: string | null;
  note?: string | null;
  reason?: StockMovementReason;
  supplierId?: string;
};

@Injectable()
export class InventoryDomainService {
  constructor(@Optional() private readonly lowStock?: LowStockService) {}

  async createBalance(
    tx: TransactionClient,
    input: Pick<RecordMovementInput, 'productId' | 'branchId' | 'quantity'>,
    userId: string,
  ) {
    requireNonNegativeQuantity(input.quantity);
    await requireAvailableTargets(tx, input.branchId, [input.productId]);
    const balance = await tx.inventoryStock.create({ data: input });
    await this.recordAdjustment(
      tx,
      balance,
      balance.quantity,
      userId,
      'Opening balance',
    );
    return balance;
  }

  async updateBalance(
    tx: TransactionClient,
    id: string,
    quantity: number,
    userId: string,
  ) {
    requireNonNegativeQuantity(quantity);
    const target = await requireAdjustableBalance(tx, id);
    const before = await this.lockQuantity(tx, target);
    const balance = await tx.inventoryStock.update({
      where: { id },
      data: { quantity },
    });
    await this.lowStock?.check(tx, target.branchId, [
      [target.productId, before - quantity],
    ]);
    await this.recordAdjustment(
      tx,
      balance,
      quantity,
      userId,
      'Balance adjustment',
    );
    return balance;
  }

  async removeBalance(tx: TransactionClient, id: string, userId: string) {
    await requireAdjustableBalance(tx, id);
    const balance = await tx.inventoryStock.delete({ where: { id } });
    await this.recordAdjustment(tx, balance, 0, userId, 'Balance removed');
    return balance;
  }

  async recordMovement(tx: TransactionClient, input: RecordMovementInput) {
    const { productId, branchId, type, quantity } = input;
    requireMovementQuantity(type, quantity);
    await requireAvailableTargets(tx, branchId, [productId]);
    const loss = await describeLoss(tx, input);
    const before =
      type === StockMovementType.ADJUSTMENT
        ? await this.lockQuantity(tx, { productId, branchId })
        : 0;

    if (type === StockMovementType.OUT || type === StockMovementType.SALE) {
      await this.deductStock(tx, productId, branchId, quantity);
      await this.lowStock?.check(tx, branchId, [[productId, quantity]]);
    } else {
      await tx.inventoryStock.upsert({
        where: { productId_branchId: { productId, branchId } },
        update: {
          quantity:
            type === StockMovementType.ADJUSTMENT
              ? quantity
              : { increment: quantity },
        },
        create: { productId, branchId, quantity },
      });
      await this.lowStock?.check(tx, branchId, [
        [productId, before - quantity],
      ]);
    }

    return tx.stockMovement.create({
      data: {
        type,
        quantity,
        productId,
        branchId,
        userId: input.userId ?? null,
        salesOrderId: input.salesOrderId ?? null,
        note: input.note ?? null,
        ...loss,
      },
      include: {
        product: true,
        branch: true,
        user: { select: PUBLIC_USER_SELECT },
        salesOrder: true,
      },
    });
  }

  async deductStockBatch(
    tx: TransactionClient,
    items: Array<{ productId: string; quantity: number }>,
    branchId: string,
    salesOrderId: string,
    userId?: string | null,
    note?: string,
  ) {
    if (!items.length) return;

    const stockItems = aggregateStockItems(items);
    await requireAvailableTargets(
      tx,
      branchId,
      stockItems.map(([productId]) => productId),
    );
    await this.deductBalances(tx, branchId, stockItems);
    await this.lowStock?.check(tx, branchId, stockItems);

    await tx.stockMovement.createMany({
      data: items.map((item) => ({
        type: StockMovementType.SALE,
        quantity: item.quantity,
        productId: item.productId,
        branchId,
        salesOrderId,
        userId: userId ?? null,
        note: note ?? 'Sales order deduction',
      })),
    });
  }

  async transferStock(
    tx: TransactionClient,
    transfer: {
      id: string;
      items: Array<{
        productId: string;
        quantity: number;
        reserveFloor?: number | null;
      }>;
      sourceBranchId: string;
      destinationBranchId: string;
    },
    userId: string,
  ) {
    const { id, items, sourceBranchId, destinationBranchId } = transfer;
    const branchIds = [sourceBranchId, destinationBranchId].sort((a, b) =>
      a.localeCompare(b),
    );
    const stockItems = aggregateStockItems(items);
    for (const branchId of branchIds) {
      await requireAvailableTargets(
        tx,
        branchId,
        stockItems.map(([productId]) => productId),
      );
    }

    // Opposite-direction transfers take balance locks in the same order.
    for (const [productId, quantity] of stockItems) {
      for (const branchId of branchIds) {
        if (branchId === sourceBranchId)
          await this.deductStock(tx, productId, branchId, quantity);
        else await this.increaseStock(tx, productId, branchId, quantity);
      }
    }
    // Balance locks are held until commit. A depleted donor rolls back both legs.
    const protectedItems = items.filter((i) => i.reserveFloor != null);
    if (protectedItems.length) {
      const balances = await tx.inventoryStock.findMany({
        where: {
          branchId: sourceBranchId,
          productId: { in: protectedItems.map((i) => i.productId) },
        },
        select: { productId: true, quantity: true },
      });
      const remaining = new Map(balances.map((b) => [b.productId, b.quantity]));
      if (
        protectedItems.some(
          (i) => (remaining.get(i.productId) ?? -1) < (i.reserveFloor ?? 0),
        )
      ) {
        throw new BadRequestException(
          'Replan transfer to protect source safety stock',
        );
      }
    }
    await this.lowStock?.check(tx, sourceBranchId, stockItems);

    await tx.stockMovement.createMany({
      data: stockItems.flatMap(([productId, quantity]) =>
        [
          { branchId: sourceBranchId, type: StockMovementType.OUT },
          { branchId: destinationBranchId, type: StockMovementType.IN },
        ].map((movement) => ({
          ...movement,
          productId,
          quantity,
          userId,
          stockTransferId: id,
          note: `Stock transfer ${id}`,
        })),
      ),
    });
  }

  /** What was in stock before it is set, while no one else can change it. */
  private async lockQuantity(
    tx: TransactionClient,
    { productId, branchId }: { productId: string; branchId: string },
  ) {
    if (!this.lowStock) return 0;
    const [balance] = await tx.$queryRaw<Array<{ quantity: number }>>`
      SELECT "quantity" FROM "InventoryStock"
      WHERE "productId" = ${productId} AND "branchId" = ${branchId} FOR UPDATE
    `;
    return balance?.quantity ?? 0;
  }

  private recordAdjustment(
    tx: TransactionClient,
    balance: Pick<
      Prisma.InventoryStockUncheckedCreateInput,
      'productId' | 'branchId'
    >,
    quantity: number,
    userId: string,
    note: string,
  ) {
    return tx.stockMovement.create({
      data: {
        type: StockMovementType.ADJUSTMENT,
        quantity,
        productId: balance.productId,
        branchId: balance.branchId,
        userId,
        note,
      },
    });
  }

  async restoreStockBatch(
    tx: TransactionClient,
    items: Array<{ productId: string; quantity: number }>,
    branchId: string,
    salesOrderId: string,
    userId?: string | null,
    note?: string,
    salesRefundId?: string,
  ) {
    if (!items.length) return;
    const stockItems = aggregateStockItems(items);

    // Returns remain possible for archived branches, but must serialize with counts.
    await tx.$queryRaw`SELECT "id" FROM "Branch" WHERE "id" = ${branchId} FOR SHARE`;

    for (const [productId, quantity] of stockItems) {
      await this.increaseStock(tx, productId, branchId, quantity);
    }

    await tx.stockMovement.createMany({
      data: items.map((item) => ({
        type: StockMovementType.RETURN,
        quantity: item.quantity,
        productId: item.productId,
        branchId,
        salesOrderId,
        ...(salesRefundId ? { salesRefundId } : {}),
        userId: userId ?? null,
        note: note ?? 'Sales order return',
      })),
    });
  }

  async snapshotStockCount(
    tx: TransactionClient,
    branchId: string,
    productIds: string[],
  ): Promise<StockCountSnapshot[]> {
    return readStockSnapshot(tx, branchId, productIds);
  }

  async reconcileStockCount(
    tx: TransactionClient,
    input: {
      stockCountId: string;
      branchId: string;
      items: (StockCountSnapshot & { counted: number })[];
      reason: string;
    },
    userId: string,
  ) {
    const { stockCountId, branchId, items, reason } = input;
    const snapshot = await this.snapshotStockCount(
      tx,
      branchId,
      items.map(({ productId }) => productId),
    );
    requireCurrentSnapshot(items, snapshot);

    for (const { productId, expected, counted } of items) {
      if (expected === counted) continue;
      requireNonNegativeQuantity(counted);
      await tx.inventoryStock.upsert({
        where: { productId_branchId: { productId, branchId } },
        update: { quantity: counted },
        create: { productId, branchId, quantity: counted },
      });
      await tx.stockMovement.create({
        data: {
          type: StockMovementType.ADJUSTMENT,
          quantity: counted,
          productId,
          branchId,
          stockCountId,
          userId,
          note: reason,
        },
      });
    }
    await this.lowStock?.check(
      tx,
      branchId,
      items.map(({ productId, expected, counted }) => [
        productId,
        expected - counted,
      ]),
    );
  }

  async receivePurchaseStock(
    tx: TransactionClient,
    input: {
      receiptId: string;
      branchId: string;
      items: Array<{ productId: string; quantity: number }>;
    },
    userId: string,
  ) {
    const { receiptId, branchId, items } = input;
    const stockItems = aggregateStockItems(items);
    await requireAvailableTargets(
      tx,
      branchId,
      stockItems.map(([productId]) => productId),
    );
    for (const [productId, quantity] of stockItems) {
      await this.increaseStock(tx, productId, branchId, quantity);
    }
    await tx.stockMovement.createMany({
      data: stockItems.map(([productId, quantity]) => ({
        type: StockMovementType.IN,
        quantity,
        productId,
        branchId,
        purchaseReceiptId: receiptId,
        userId,
      })),
    });
  }

  private increaseStock(
    tx: TransactionClient,
    productId: string,
    branchId: string,
    quantity: number,
  ) {
    return tx.inventoryStock.upsert({
      where: { productId_branchId: { productId, branchId } },
      update: { quantity: { increment: quantity } },
      create: { productId, branchId, quantity },
    });
  }

  private async deductBalances(
    tx: TransactionClient,
    branchId: string,
    stockItems: [string, number][],
  ) {
    if (stockItems.length === 1) {
      const [[productId, quantity]] = stockItems;
      return this.deductStock(tx, productId, branchId, quantity);
    }

    // Lock in product order even if cashiers submitted opposite line orders.
    // The count guard prevents a partial write if any balance is missing or short.
    const ids = stockItems.map(([id]) => id);
    const quantities = stockItems.map(([, units]) => units);
    if (quantities.some((units) => !Number.isSafeInteger(units))) {
      throw new BadRequestException('Invalid stock quantity');
    }
    const count = await tx.$executeRaw`
      WITH wanted AS (
        SELECT * FROM unnest(${ids}::text[], ${quantities}::bigint[]) AS u(product_id, units)
      ), locked AS MATERIALIZED (
        SELECT s.id, w.units
        FROM "InventoryStock" s JOIN wanted w ON s."productId" = w.product_id
        WHERE s."branchId" = ${branchId} AND s.quantity >= w.units
        ORDER BY s."productId" COLLATE "C" FOR UPDATE OF s
      )
      UPDATE "InventoryStock" AS stock
      SET quantity = stock.quantity - locked.units, "updatedAt" = statement_timestamp() AT TIME ZONE 'UTC'
      FROM locked
      WHERE stock.id = locked.id AND (SELECT count(*) FROM locked) = ${ids.length}
    `;
    this.requireDeductions(count, ids.length);
  }

  private async deductStock(
    tx: TransactionClient,
    productId: string,
    branchId: string,
    quantity: number,
  ) {
    const { count } = await tx.inventoryStock.updateMany({
      where: { productId, branchId, quantity: { gte: quantity } },
      data: { quantity: { decrement: quantity } },
    });

    this.requireDeductions(count, 1);
  }

  private requireDeductions(count: number, expected: number) {
    if (count !== expected) {
      throw new BadRequestException(
        'Insufficient stock to complete operation. Stock may have been modified concurrently.',
      );
    }
  }
}
