import { Decimal } from '@prisma/client/runtime/client';
import { SalesOrderStatus } from '../generated/prisma/enums';
import type { PrismaService } from '../prisma/prisma.service';
import { SalesOrderItemsService } from './sales-order-items.service';

jest.mock('../prisma/prisma.service', () => ({
  PrismaService: class PrismaService {},
}));

describe('SalesOrderItemsService', () => {
  it('rejects archived products before adding a draft line', async () => {
    const tx = {
      $queryRaw: jest.fn(),
      salesOrder: {
        findUniqueOrThrow: jest
          .fn()
          .mockResolvedValue({ status: SalesOrderStatus.DRAFT }),
      },
      product: {
        findUniqueOrThrow: jest
          .fn()
          .mockResolvedValue({ archivedAt: new Date() }),
      },
      salesOrderItem: { create: jest.fn() },
    };
    const prisma = {
      $transaction: (operation: (client: typeof tx) => unknown) =>
        operation(tx),
    };
    const service = new SalesOrderItemsService(
      prisma as unknown as PrismaService,
    );

    await expect(
      service.create(
        {
          salesOrderId: 'order-1',
          productId: 'product-1',
          quantity: 1,
        },
        'user-1',
      ),
    ).rejects.toThrow('Archived products cannot be added to an order');
    expect(tx.salesOrderItem.create).not.toHaveBeenCalled();
  });

  it('creates, lists, finds, updates, and removes draft sales order items', async () => {
    const order = {
      id: 'o-1',
      orderNumber: 'ORD-1',
      branchId: 'b-1',
      status: SalesOrderStatus.DRAFT,
      totalAmount: 20,
      promoCodeId: null,
      pointsRedeemed: 0,
      pointValue: new Decimal(1),
      discountAmount: new Decimal(5),
      manualDiscount: new Decimal(5),
      taxRate: new Decimal(10),
      updatedAt: new Date(),
    };
    const item = {
      id: 'item-1',
      salesOrderId: 'o-1',
      productId: 'p-1',
      quantity: 2,
      unitPrice: 10,
      lineTotal: 20,
      salesOrder: order,
    };
    const tx = {
      $queryRaw: jest.fn(),
      salesOrder: {
        findUniqueOrThrow: jest.fn().mockResolvedValue(order),
        update: jest.fn().mockResolvedValue(order),
      },
      product: {
        findUniqueOrThrow: jest
          .fn()
          .mockResolvedValue({ id: 'p-1', price: 10, archivedAt: null }),
      },
      salesOrderItem: {
        create: jest.fn().mockResolvedValue(item),
        findMany: jest.fn().mockResolvedValue([item]),
        findUniqueOrThrow: jest.fn().mockResolvedValue(item),
        update: jest
          .fn()
          .mockResolvedValue({ ...item, quantity: 3, lineTotal: 30 }),
        delete: jest.fn().mockResolvedValue(item),
        aggregate: jest
          .fn()
          .mockResolvedValue({ _sum: { lineTotal: new Decimal(30) } }),
      },
      salesOrderPayment: { findMany: jest.fn().mockResolvedValue([]) },
      activityEvent: { create: jest.fn() },
    };
    const prisma = {
      ...tx,
      $transaction: (op: (client: typeof tx) => unknown) => op(tx),
    };
    const service = new SalesOrderItemsService(
      prisma as unknown as PrismaService,
    );

    await expect(
      service.create(
        { salesOrderId: 'o-1', productId: 'p-1', quantity: 2 },
        'u-1',
      ),
    ).resolves.toBe(item);
    await expect(service.findAll()).resolves.toEqual([item]);
    await expect(service.findOne('item-1')).resolves.toBe(item);
    await expect(
      service.update('item-1', { quantity: 3 }, 'u-1'),
    ).resolves.toMatchObject({ quantity: 3, lineTotal: 30 });
    expect(tx.salesOrder.update).toHaveBeenLastCalledWith({
      where: { id: 'o-1' },
      data: {
        subtotal: 30,
        discountAmount: 5,
        taxAmount: 2.5,
        totalAmount: 27.5,
        pointsRedeemed: 0,
      },
    });
    await expect(service.remove('item-1', 'u-1')).resolves.toBe(item);

    expect(() => service.update('item-1', { quantity: 0 }, 'u-1')).toThrow(
      'greater than zero',
    );

    tx.salesOrderItem.findUniqueOrThrow.mockResolvedValueOnce({
      ...item,
      salesOrder: { ...order, status: SalesOrderStatus.COMPLETED },
    });
    await expect(
      service.update('item-1', { quantity: 4 }, 'u-1'),
    ).rejects.toThrow('DRAFT');

    tx.salesOrderItem.findUniqueOrThrow.mockResolvedValueOnce({
      ...item,
      salesOrder: { ...order, status: SalesOrderStatus.COMPLETED },
    });
    await expect(service.remove('item-1', 'u-1')).rejects.toThrow('DRAFT');
  });
});
