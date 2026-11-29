import { BadRequestException, Injectable } from '@nestjs/common';
import { PUBLIC_USER_SELECT } from '../common/constants/prisma-selects';
import type { Prisma } from '../generated/prisma/client';
import { StockMovementType } from '../generated/prisma/enums';
import { PrismaService } from '../prisma/prisma.service';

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
};

@Injectable()
export class InventoryDomainService {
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
    await this.requireAdjustableBalance(tx, id);
    const balance = await tx.inventoryStock.update({
      where: { id },
      data: { quantity },
    });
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

    if (type === StockMovementType.OUT || type === StockMovementType.SALE) {
      await this.deductStock(tx, productId, branchId, quantity);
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

    const stockItems = this.aggregateStockItems(items);
    await this.requireAvailableTargets(
      tx,
      branchId,
      stockItems.map(([productId]) => productId),
    );
    for (const [productId, quantity] of stockItems) {
      await this.deductStock(tx, productId, branchId, quantity);
    }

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

  private async requireAdjustableBalance(tx: TransactionClient, id: string) {
    const { branchId, productId } = await tx.inventoryStock.findUniqueOrThrow({
      where: { id },
      select: { branchId: true, productId: true },
    });
    await this.requireAvailableTargets(tx, branchId, [productId]);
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
  ) {
    if (!items.length) return;

    for (const [productId, quantity] of this.aggregateStockItems(items)) {
      await tx.inventoryStock.upsert({
        where: {
          productId_branchId: { productId, branchId },
        },
        update: {
          quantity: { increment: quantity },
        },
        create: {
          productId,
          branchId,
          quantity,
        },
      });
    }

    await tx.stockMovement.createMany({
      data: items.map((item) => ({
        type: StockMovementType.RETURN,
        quantity: item.quantity,
        productId: item.productId,
        branchId,
        salesOrderId,
        userId: userId ?? null,
        note: note ?? 'Sales order return',
      })),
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
