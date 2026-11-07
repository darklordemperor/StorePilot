import { BadRequestException, Injectable } from '@nestjs/common';
import { PUBLIC_USER_SELECT } from '../common/constants/prisma-selects';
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
  computeNextQuantity(
    currentQuantity: number,
    movementQuantity: number,
    movementType: StockMovementType,
  ): number {
    if (movementQuantity < 0) {
      throw new BadRequestException('Movement quantity cannot be negative');
    }

    if (
      movementType === StockMovementType.IN ||
      movementType === StockMovementType.RETURN
    ) {
      return currentQuantity + movementQuantity;
    }

    if (
      movementType === StockMovementType.OUT ||
      movementType === StockMovementType.SALE
    ) {
      const next = currentQuantity - movementQuantity;
      if (next < 0) {
        throw new BadRequestException(
          `Insufficient stock. Current stock is ${currentQuantity}, but ${movementQuantity} was requested.`,
        );
      }
      return next;
    }

    // ADJUSTMENT represents setting target stock directly
    return movementQuantity;
  }

  async recordMovement(tx: TransactionClient, input: RecordMovementInput) {
    if (input.quantity <= 0 && input.type !== StockMovementType.ADJUSTMENT) {
      throw new BadRequestException(
        'Movement quantity must be greater than zero',
      );
    }

    const currentStock = await tx.inventoryStock.findUnique({
      where: {
        productId_branchId: {
          productId: input.productId,
          branchId: input.branchId,
        },
      },
    });

    const currentQuantity = currentStock?.quantity ?? 0;
    const nextQuantity = this.computeNextQuantity(
      currentQuantity,
      input.quantity,
      input.type,
    );

    await tx.inventoryStock.upsert({
      where: {
        productId_branchId: {
          productId: input.productId,
          branchId: input.branchId,
        },
      },
      update: { quantity: nextQuantity },
      create: {
        productId: input.productId,
        branchId: input.branchId,
        quantity: nextQuantity,
      },
    });

    return tx.stockMovement.create({
      data: {
        type: input.type,
        quantity: input.quantity,
        productId: input.productId,
        branchId: input.branchId,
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

    const aggregated = new Map<string, number>();
    for (const item of items) {
      if (item.quantity <= 0) {
        throw new BadRequestException(
          'Movement quantity must be greater than zero',
        );
      }
      aggregated.set(
        item.productId,
        (aggregated.get(item.productId) ?? 0) + item.quantity,
      );
    }

    for (const [productId, quantity] of aggregated.entries()) {
      const updateResult = await tx.inventoryStock.updateMany({
        where: {
          productId,
          branchId,
          quantity: { gte: quantity },
        },
        data: {
          quantity: { decrement: quantity },
        },
      });

      if (updateResult.count === 0) {
        throw new BadRequestException(
          'Insufficient stock to complete operation. Stock may have been modified concurrently.',
        );
      }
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

  async restoreStockBatch(
    tx: TransactionClient,
    items: Array<{ productId: string; quantity: number }>,
    branchId: string,
    salesOrderId: string,
    userId?: string | null,
    note?: string,
  ) {
    if (!items.length) return;

    const aggregated = new Map<string, number>();
    for (const item of items) {
      if (item.quantity <= 0) {
        throw new BadRequestException(
          'Movement quantity must be greater than zero',
        );
      }
      aggregated.set(
        item.productId,
        (aggregated.get(item.productId) ?? 0) + item.quantity,
      );
    }

    for (const [productId, quantity] of aggregated.entries()) {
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
}
