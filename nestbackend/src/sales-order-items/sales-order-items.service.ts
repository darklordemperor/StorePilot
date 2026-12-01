import { BadRequestException, Injectable } from '@nestjs/common';
import { recordSaleActivity } from '../activity/record-activity';
import { SalesOrderStatus } from '../generated/prisma/enums';
import { PrismaService } from '../prisma/prisma.service';
import {
  lockSalesOrder,
  lockSalesOrderForItem,
} from '../sales-orders/lock-sales-order';
import { CreateSalesOrderItemRecordDto } from './dto/create-sales-order-item-record.dto';
import { UpdateSalesOrderItemDto } from './dto/update-sales-order-item.dto';

@Injectable()
export class SalesOrderItemsService {
  constructor(private readonly prisma: PrismaService) {}

  create(dto: CreateSalesOrderItemRecordDto, actorId: string) {
    if (dto.quantity <= 0) {
      throw new BadRequestException('Item quantity must be greater than zero');
    }

    return this.prisma.$transaction(async (tx) => {
      await lockSalesOrder(tx, dto.salesOrderId);
      const order = await tx.salesOrder.findUniqueOrThrow({
        where: { id: dto.salesOrderId },
      });

      if (order.status !== SalesOrderStatus.DRAFT) {
        throw new BadRequestException(
          'Cannot add items to a sales order that is not in DRAFT status',
        );
      }

      const product = await tx.product.findUniqueOrThrow({
        where: { id: dto.productId },
      });
      if (product.archivedAt) {
        throw new BadRequestException(
          'Archived products cannot be added to an order',
        );
      }
      const unitPrice = dto.unitPrice ?? Number(product.price);
      const lineTotal = Math.round(unitPrice * dto.quantity * 100) / 100;

      const item = await tx.salesOrderItem.create({
        data: {
          salesOrderId: dto.salesOrderId,
          productId: dto.productId,
          quantity: dto.quantity,
          unitPrice,
          lineTotal,
        },
        include: { product: true, salesOrder: true },
      });

      const updated = await tx.salesOrder.update({
        where: { id: dto.salesOrderId },
        data: { totalAmount: { increment: lineTotal } },
      });
      await recordSaleActivity(
        tx,
        'SALE_EDITED',
        actorId,
        updated,
        updated.updatedAt,
      );

      return item;
    });
  }

  findAll() {
    return this.prisma.salesOrderItem.findMany({
      orderBy: { createdAt: 'desc' },
      include: { product: true, salesOrder: true },
    });
  }

  findOne(id: string) {
    return this.prisma.salesOrderItem.findUniqueOrThrow({
      where: { id },
      include: { product: true, salesOrder: true },
    });
  }

  update(id: string, dto: UpdateSalesOrderItemDto, actorId: string) {
    if (dto.quantity !== undefined && dto.quantity <= 0) {
      throw new BadRequestException('Item quantity must be greater than zero');
    }

    return this.prisma.$transaction(async (tx) => {
      await lockSalesOrderForItem(tx, id);
      const existing = await tx.salesOrderItem.findUniqueOrThrow({
        where: { id },
        include: { salesOrder: true },
      });

      if (existing.salesOrder.status !== SalesOrderStatus.DRAFT) {
        throw new BadRequestException(
          'Cannot modify items of a sales order that is not in DRAFT status',
        );
      }

      const quantity = dto.quantity ?? existing.quantity;
      const unitPrice = dto.unitPrice ?? Number(existing.unitPrice);
      const lineTotal = Math.round(quantity * unitPrice * 100) / 100;
      const diff =
        Math.round((lineTotal - Number(existing.lineTotal)) * 100) / 100;

      if (lineTotal < 0) {
        throw new BadRequestException('Line total cannot be negative');
      }

      const item = await tx.salesOrderItem.update({
        where: { id },
        data: { quantity, unitPrice, lineTotal },
        include: { product: true, salesOrder: true },
      });

      const updated = await tx.salesOrder.update({
        where: { id: existing.salesOrderId },
        data: { totalAmount: { increment: diff } },
      });
      if (
        quantity !== existing.quantity ||
        unitPrice !== Number(existing.unitPrice)
      ) {
        await recordSaleActivity(
          tx,
          'SALE_EDITED',
          actorId,
          updated,
          updated.updatedAt,
        );
      }

      return item;
    });
  }

  remove(id: string, actorId: string) {
    return this.prisma.$transaction(async (tx) => {
      await lockSalesOrderForItem(tx, id);
      const existing = await tx.salesOrderItem.findUniqueOrThrow({
        where: { id },
        include: { salesOrder: true },
      });

      if (existing.salesOrder.status !== SalesOrderStatus.DRAFT) {
        throw new BadRequestException(
          'Cannot delete items from a sales order that is not in DRAFT status',
        );
      }

      const deleted = await tx.salesOrderItem.delete({
        where: { id },
        include: { product: true, salesOrder: true },
      });

      const updated = await tx.salesOrder.update({
        where: { id: existing.salesOrderId },
        data: { totalAmount: { decrement: existing.lineTotal } },
      });
      await recordSaleActivity(
        tx,
        'SALE_EDITED',
        actorId,
        updated,
        updated.updatedAt,
      );

      return deleted;
    });
  }
}
