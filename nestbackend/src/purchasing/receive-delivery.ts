import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { recordPurchaseActivity } from '../activity/record-activity';
import { PurchaseOrderStatus } from '../generated/prisma/enums';
import {
  InventoryDomainService,
  type TransactionClient,
} from '../inventory/inventory-domain.service';
import { ReceivePurchaseOrderDto } from './dto/purchase-order.dto';
import { purchaseDetailInclude } from './purchase-queries';
import { purchaseTotals } from './purchase-totals';
import { updateWeightedAverageCosts } from './purchase-cost';

export function deliveryStatus(
  order: {
    status: PurchaseOrderStatus;
    items: Array<{
      productId: string;
      quantity: number;
      receivedQuantity: number;
    }>;
  },
  items: ReceivePurchaseOrderDto['items'],
) {
  if (order.status === PurchaseOrderStatus.RECEIVED)
    throw new ConflictException(
      'This purchase order has already been received',
    );
  if (order.status === PurchaseOrderStatus.CANCELLED)
    throw new ConflictException('This purchase order has been cancelled');
  const remainingByProduct = new Map(
    order.items.map((item) => [
      item.productId,
      item.quantity - item.receivedQuantity,
    ]),
  );
  for (const item of items) {
    const remaining = remainingByProduct.get(item.productId) ?? 0;
    if (item.quantity > remaining) {
      throw new BadRequestException(
        'Delivery quantities must be within the remaining quantities on the order',
      );
    }
    remainingByProduct.set(item.productId, remaining - item.quantity);
  }
  return [...remainingByProduct.values()].some((value) => value > 0)
    ? PurchaseOrderStatus.PARTIALLY_RECEIVED
    : PurchaseOrderStatus.RECEIVED;
}

export async function receiveDelivery(
  tx: TransactionClient,
  inventory: InventoryDomainService,
  id: string,
  dto: ReceivePurchaseOrderDto,
  actorId: string,
) {
  const { receiptId, items } = dto;
  // Serialize changes against the outstanding quantities of this order.
  const locked = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT "id" FROM "PurchaseOrder" WHERE "id" = ${id} FOR UPDATE
      `;
  if (!locked.length) throw new NotFoundException('Purchase order not found');

  const prior = await tx.purchaseReceipt.findUnique({
    where: { id: receiptId },
    include: { items: true },
  });
  if (prior) {
    const requested = new Map(
      items.map((item) => [item.productId, item.quantity]),
    );
    if (
      prior.purchaseOrderId !== id ||
      prior.items.length !== items.length ||
      prior.items.some(
        (item) => requested.get(item.productId) !== item.quantity,
      )
    ) {
      throw new ConflictException(
        'This receipt reference belongs to a different delivery',
      );
    }
    return null;
  }

  const order = await tx.purchaseOrder.findUniqueOrThrow({
    where: { id },
    include: { items: true },
  });
  const status = deliveryStatus(order, items);
  const claim = await tx.purchaseReceipt.createMany({
    data: { id: receiptId, purchaseOrderId: id, receivedById: actorId },
    skipDuplicates: true,
  });
  if (!claim.count)
    throw new ConflictException(
      'This receipt reference belongs to a different delivery',
    );
  await tx.purchaseReceiptLine.createMany({
    data: items.map((item) => ({ ...item, purchaseReceiptId: receiptId })),
  });
  await updateWeightedAverageCosts(tx, order.items, items);
  await inventory.receivePurchaseStock(
    tx,
    { receiptId, branchId: order.branchId, items },
    actorId,
  );

  const updated = await tx.purchaseOrder.update({
    where: { id },
    data: {
      status,
      items: {
        update: items.map(({ productId, quantity }) => ({
          where: {
            purchaseOrderId_productId: { purchaseOrderId: id, productId },
          },
          data: { receivedQuantity: { increment: quantity } },
        })),
      },
    },
    include: purchaseDetailInclude,
  });
  const totals = purchaseTotals(updated.items, updated.status);
  await recordPurchaseActivity(tx, 'PURCHASE_RECEIVED', actorId, {
    id: updated.id,
    orderNumber: updated.orderNumber,
    branchId: updated.branchId,
    relatedId: receiptId,
  });
  return { ...updated, ...totals };
}
