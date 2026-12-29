import {
  BadRequestException,
  ConflictException,
  Injectable,
  Optional,
} from '@nestjs/common';
import { PUBLIC_USER_SELECT } from '../common/constants/prisma-selects';
import type { Prisma } from '../generated/prisma/client';
import {
  StockMovementReason,
  StockMovementType,
} from '../generated/prisma/enums';
import { PrismaService } from '../prisma/prisma.service';
import { LowStockService } from './low-stock.service';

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

type StockCountSnapshot = {
  productId: string;
  expected: number;
  movementCount: number;
};

@Injectable()
export class InventoryDomainService {
  constructor(@Optional() private readonly lowStock?: LowStockService) {}

  async createBalance(
    tx: TransactionClient,
    input: Pick<RecordMovementInput, 'productId' | 'branchId' | 'quantity'>,
    userId: string,
  ) {
    this.requireNonNegativeQuantity(input.quantity);
    await this.requireAvailableTargets(tx, input.branchId, [input.productId]);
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
    this.requireNonNegativeQuantity(quantity);
    const target = await this.requireAdjustableBalance(tx, id);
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
    await this.requireAdjustableBalance(tx, id);
    const balance = await tx.inventoryStock.delete({ where: { id } });
    await this.recordAdjustment(tx, balance, 0, userId, 'Balance removed');
    return balance;
  }

  async recordMovement(tx: TransactionClient, input: RecordMovementInput) {
    const { productId, branchId, type, quantity } = input;
    if (quantity <= 0 && type !== StockMovementType.ADJUSTMENT) {
      throw new BadRequestException(
        'Movement quantity must be greater than zero',
      );
    }
    this.requireNonNegativeQuantity(quantity);
    await this.requireAvailableTargets(tx, branchId, [productId]);
    const loss = await this.describeLoss(tx, input);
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

  /** Checks why stock leaves without a sale, and keeps what it cost. */
  private async describeLoss(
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

  async deductStockBatch(
    tx: TransactionClient,
    items: Array<{ productId: string; quantity: number }>,
    branchId: string,
    salesOrderId: string,
    userId?: string | null,
    note?: string,
  ) {
    if (!items.length) return;

    const stockItems = this.aggregateStockItems(items);
    await this.requireAvailableTargets(
      tx,
      branchId,
      stockItems.map(([productId]) => productId),
    );
    for (const [productId, quantity] of stockItems) {
      await this.deductStock(tx, productId, branchId, quantity);
    }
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
    const stockItems = this.aggregateStockItems(items);
    for (const branchId of branchIds) {
      await this.requireAvailableTargets(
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

  private async requireAdjustableBalance(tx: TransactionClient, id: string) {
    const { branchId, productId } = await tx.inventoryStock.findUniqueOrThrow({
      where: { id },
      select: { branchId: true, productId: true },
    });
    await this.requireAvailableTargets(tx, branchId, [productId]);
    return { branchId, productId };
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

  private requireNonNegativeQuantity(quantity: number) {
    if (quantity < 0) {
      throw new BadRequestException('Movement quantity cannot be negative');
    }
  }

  private async requireAvailableTargets(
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
    const stockItems = this.aggregateStockItems(items);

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
    const current = new Map(snapshot.map((line) => [line.productId, line]));
    if (
      items.some(({ productId, expected, movementCount }) => {
        const now = current.get(productId);
        return (
          now?.expected !== expected || now.movementCount !== movementCount
        );
      })
    ) {
      throw new ConflictException({
        code: 'STALE_STOCK_COUNT',
        message:
          'Stock changed after this count started. Request a recount before adjusting stock.',
      });
    }

    for (const { productId, expected, counted } of items) {
      if (expected === counted) continue;
      this.requireNonNegativeQuantity(counted);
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
    const stockItems = this.aggregateStockItems(items);
    await this.requireAvailableTargets(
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

    if (count === 0) {
      throw new BadRequestException(
        'Insufficient stock to complete operation. Stock may have been modified concurrently.',
      );
    }
  }

  private aggregateStockItems(
    items: Array<{ productId: string; quantity: number }>,
  ) {
    const quantities = new Map<string, number>();
    for (const { productId, quantity } of items) {
      if (quantity <= 0) {
        throw new BadRequestException(
          'Movement quantity must be greater than zero',
        );
      }
      quantities.set(productId, (quantities.get(productId) ?? 0) + quantity);
    }

    // Take stock row locks in the same order for overlapping multi-product sales.
    return [...quantities].sort(([first], [second]) =>
      first.localeCompare(second),
    );
  }
}
