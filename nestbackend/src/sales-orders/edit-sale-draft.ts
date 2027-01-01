import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import { Decimal } from '@prisma/client/runtime/client';
import { recordSaleActivity } from '../activity/record-activity';
import type { Prisma } from '../generated/prisma/client';
import { Role, SalesOrderStatus } from '../generated/prisma/enums';
import { repriceDraft } from './sale-totals';
import type { UpdateDraftItemsDto } from './dto/update-draft-items.dto';
import { lockSalesOrder } from './lock-sales-order';
import { orderDetailInclude } from './sale-selects';

async function newLinePrices(
  tx: Prisma.TransactionClient,
  dto: UpdateDraftItemsDto,
  storeId: string,
) {
  const newProductIds = [
    ...new Set(
      dto.items.filter((item) => !item.id).map((item) => item.productId),
    ),
  ];
  const products = newProductIds.length
    ? await tx.product.findMany({
        where: {
          id: { in: newProductIds },
          storeId,
          isActive: true,
          archivedAt: null,
        },
        select: { id: true, price: true, cost: true },
      })
    : [];
  const prices = new Map(
    products.map((product) => [product.id, product.price]),
  );
  const costs = new Map(products.map((product) => [product.id, product.cost]));
  if (prices.size !== newProductIds.length) {
    throw new BadRequestException(
      'New draft items must be active products from the order’s store',
    );
  }
  return { prices, costs };
}

export async function editSaleDraft(
  tx: Prisma.TransactionClient,
  id: string,
  dto: UpdateDraftItemsDto,
  actorId: string,
  actorRole: string,
) {
  await lockSalesOrder(tx, id);
  const order = await tx.salesOrder.findUniqueOrThrow({
    where: { id },
    include: { items: true },
  });
  if (
    order.status !== SalesOrderStatus.DRAFT ||
    order.updatedAt.getTime() !== Date.parse(dto.updatedAt)
  ) {
    throw new ConflictException({
      code: 'DRAFT_ORDER_CHANGED',
      message: 'This order has changed. Reload it before editing again.',
    });
  }

  const existingItems = new Map(order.items.map((item) => [item.id, item]));
  const requestedIds = dto.items.flatMap((item) => (item.id ? [item.id] : []));
  const retainedIds = new Set(requestedIds);
  if (retainedIds.size !== requestedIds.length) {
    throw new BadRequestException('Draft item IDs must be unique');
  }

  if (
    dto.items.some(
      (item) =>
        item.id && existingItems.get(item.id)?.productId !== item.productId,
    )
  ) {
    throw new BadRequestException(
      'An existing draft line must keep its original product',
    );
  }

  const deletedIds = order.items
    .filter((item) => !retainedIds.has(item.id))
    .map((item) => item.id);
  if (deletedIds.length && actorRole !== Role.OWNER) {
    throw new ForbiddenException('Only owners can remove saved draft items');
  }

  const { prices, costs } = await newLinePrices(tx, dto, order.storeId);

  const update: Prisma.SalesOrderItemUpdateWithWhereUniqueWithoutSalesOrderInput[] =
    [];
  const create: Prisma.SalesOrderItemUncheckedCreateWithoutSalesOrderInput[] =
    [];
  let subtotal = new Decimal(0);
  for (const item of dto.items) {
    const unitPrice = item.id
      ? existingItems.get(item.id)!.unitPrice
      : prices.get(item.productId)!;
    const lineTotal = unitPrice
      .times(item.quantity)
      .toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
    subtotal = subtotal.plus(lineTotal);
    if (item.id) {
      update.push({
        where: { id: item.id },
        data: { quantity: item.quantity, lineTotal },
      });
    } else {
      create.push({
        productId: item.productId,
        unitPrice,
        unitCost: costs.get(item.productId) ?? new Decimal(0),
        quantity: item.quantity,
        lineTotal,
      });
    }
  }

  const updated = await tx.salesOrder.update({
    where: { id },
    data: {
      ...(await repriceDraft(tx, order, subtotal)),
      updatedAt: new Date(Math.max(Date.now(), order.updatedAt.getTime() + 1)),
      items: { update, create, deleteMany: { id: { in: deletedIds } } },
    },
    include: orderDetailInclude,
  });
  await recordSaleActivity(
    tx,
    'SALE_EDITED',
    actorId,
    updated,
    updated.updatedAt,
  );
  return updated;
}
