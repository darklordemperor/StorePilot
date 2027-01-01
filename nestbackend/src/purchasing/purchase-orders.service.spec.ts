import { transactionMock } from '../../test/unit-fixtures';
import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { Decimal } from '@prisma/client/runtime/client';
import { PurchaseOrderStatus } from '../generated/prisma/enums';
import type { InventoryDomainService } from '../inventory/inventory-domain.service';
import type { PrismaService } from '../prisma/prisma.service';
import { PurchaseOrdersService } from './purchase-orders.service';

jest.mock('../prisma/prisma.service', () => ({
  PrismaService: class PrismaService {},
}));

describe('PurchaseOrdersService', () => {
  function arrange() {
    const tx = {
      $queryRaw: jest.fn(),
      supplier: { findFirst: jest.fn() },
      purchaseOrder: {
        create: jest.fn(),
        findUniqueOrThrow: jest.fn(),
        update: jest.fn(),
        findMany: jest.fn(),
      },
      purchaseReceipt: {
        findUnique: jest.fn(),
        createMany: jest.fn(),
      },
      purchaseReceiptLine: { createMany: jest.fn() },
      activityEvent: { create: jest.fn() },
    };
    const prisma = {
      ...tx,
      $transaction: transactionMock(tx),
    };
    const inventory = {
      receivePurchaseStock: jest.fn(),
    };

    const service = new PurchaseOrdersService(
      prisma as unknown as PrismaService,
      inventory as unknown as InventoryDomainService,
    );

    return { tx, prisma, inventory, service };
  }
  type Fixture = ReturnType<typeof arrange>;
  let tx: Fixture['tx'];
  let prisma: Fixture['prisma'];
  let inventory: Fixture['inventory'];
  let service: Fixture['service'];
  beforeEach(() => {
    ({ tx, prisma, inventory, service } = arrange());
  });

  it('rejects creating a purchase order when supplier is archived or missing', async () => {
    tx.$queryRaw.mockResolvedValueOnce([{ storeId: 'store-1' }]);
    tx.supplier.findFirst.mockResolvedValueOnce(null);

    await expect(
      service.create(
        {
          orderNumber: 'PO-1',
          branchId: 'branch-1',
          supplierId: 'supplier-1',
          items: [{ productId: 'prod-1', quantity: 5, unitCost: 10 }],
        },
        'actor-1',
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('cancels an unreceived purchase order and records PURCHASE_CANCELLED', async () => {
    tx.$queryRaw.mockResolvedValueOnce([{ id: 'po-1' }]);
    tx.purchaseOrder.findUniqueOrThrow.mockResolvedValueOnce({
      id: 'po-1',
      orderNumber: 'PO-1',
      branchId: 'branch-1',
      status: PurchaseOrderStatus.ORDERED,
      items: [
        {
          productId: 'prod-1',
          quantity: 10,
          receivedQuantity: 0,
          unitCost: new Decimal('5.00'),
        },
      ],
    });
    tx.purchaseOrder.update.mockResolvedValueOnce({
      id: 'po-1',
      orderNumber: 'PO-1',
      branchId: 'branch-1',
      status: PurchaseOrderStatus.CANCELLED,
      items: [
        {
          productId: 'prod-1',
          quantity: 10,
          receivedQuantity: 0,
          unitCost: new Decimal('5.00'),
        },
      ],
      receipts: [],
    });

    const result = await service.cancel(
      'po-1',
      { reason: 'Supplier out of stock' },
      'actor-1',
    );

    expect(result.status).toBe(PurchaseOrderStatus.CANCELLED);
    expect(result.remainingQuantity).toBe(0);
    expect(tx.activityEvent.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        action: 'PURCHASE_CANCELLED',
        subjectId: 'po-1',
        note: 'Supplier out of stock',
      }) as unknown,
    });
  });

  it('short-closes remaining quantities when cancelling a partially received PO', async () => {
    tx.$queryRaw.mockResolvedValueOnce([{ id: 'po-2' }]);
    tx.purchaseOrder.findUniqueOrThrow.mockResolvedValueOnce({
      id: 'po-2',
      orderNumber: 'PO-2',
      branchId: 'branch-1',
      status: PurchaseOrderStatus.PARTIALLY_RECEIVED,
      items: [
        {
          productId: 'prod-1',
          quantity: 10,
          receivedQuantity: 4,
          unitCost: new Decimal('5.00'),
        },
      ],
    });
    tx.purchaseOrder.update.mockResolvedValueOnce({
      id: 'po-2',
      orderNumber: 'PO-2',
      branchId: 'branch-1',
      status: PurchaseOrderStatus.RECEIVED,
      items: [
        {
          productId: 'prod-1',
          quantity: 4,
          receivedQuantity: 4,
          unitCost: new Decimal('5.00'),
        },
      ],
      receipts: [],
    });

    const result = await service.cancel(
      'po-2',
      { reason: 'Short delivery' },
      'actor-1',
    );

    expect(result.status).toBe(PurchaseOrderStatus.RECEIVED);
    expect(result.remainingQuantity).toBe(0);
    expect(result.totalAmount).toBe('20.00');
  });

  it('rejects receiving a cancelled purchase order and missing orders', async () => {
    tx.$queryRaw.mockResolvedValueOnce([]);
    await expect(
      service.receive(
        'missing',
        { receiptId: 'r-1', items: [{ productId: 'p-1', quantity: 1 }] },
        'actor-1',
      ),
    ).rejects.toBeInstanceOf(NotFoundException);

    tx.$queryRaw.mockResolvedValueOnce([{ id: 'po-1' }]);
    tx.purchaseReceipt.findUnique.mockResolvedValueOnce(null);
    tx.purchaseOrder.findUniqueOrThrow.mockResolvedValueOnce({
      id: 'po-1',
      status: PurchaseOrderStatus.CANCELLED,
      items: [],
    });
    await expect(
      service.receive(
        'po-1',
        { receiptId: 'r-1', items: [{ productId: 'p-1', quantity: 1 }] },
        'actor-1',
      ),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('lists orders by view, creates orders, and records partial/full deliveries', async () => {
    tx.purchaseOrder.findMany.mockResolvedValueOnce([
      {
        id: 'po-1',
        orderNumber: 'PO-1',
        status: PurchaseOrderStatus.ORDERED,
        items: [
          {
            quantity: 5,
            receivedQuantity: 1,
            unitCost: new Decimal('10.00'),
          },
        ],
      },
    ]);
    const list = await service.findAll({
      view: 'awaiting',
      search: 'PO',
      page: 1,
      limit: 10,
    });
    expect(list[0].remainingQuantity).toBe(4);
    expect(list[0].totalAmount).toBe('50.00');

    tx.$queryRaw
      .mockResolvedValueOnce([{ storeId: 'store-1' }])
      .mockResolvedValueOnce([{ id: 'prod-1' }]);
    tx.supplier.findFirst.mockResolvedValueOnce({ id: 'sup-1' });
    tx.purchaseOrder.create.mockResolvedValueOnce({
      id: 'po-new',
      orderNumber: 'PO-NEW',
      branchId: 'branch-1',
      status: PurchaseOrderStatus.ORDERED,
      items: [
        {
          productId: 'prod-1',
          quantity: 5,
          receivedQuantity: 0,
          unitCost: new Decimal('4.00'),
        },
      ],
      receipts: [],
    });
    const created = await service.create(
      {
        orderNumber: 'PO-NEW',
        branchId: 'branch-1',
        supplierId: 'sup-1',
        items: [{ productId: 'prod-1', quantity: 5, unitCost: 4 }],
      },
      'actor-1',
    );
    expect(created.totalAmount).toBe('20.00');

    tx.$queryRaw.mockResolvedValueOnce([{ id: 'po-new' }]);
    tx.purchaseReceipt.findUnique.mockResolvedValueOnce(null);
    tx.purchaseOrder.findUniqueOrThrow.mockResolvedValueOnce({
      id: 'po-new',
      branchId: 'branch-1',
      status: PurchaseOrderStatus.ORDERED,
      items: [{ productId: 'prod-1', quantity: 5, receivedQuantity: 0 }],
    });
    tx.purchaseReceipt.createMany.mockResolvedValueOnce({ count: 1 });
    tx.purchaseOrder.update.mockResolvedValueOnce({
      id: 'po-new',
      orderNumber: 'PO-NEW',
      branchId: 'branch-1',
      status: PurchaseOrderStatus.RECEIVED,
      items: [
        {
          productId: 'prod-1',
          quantity: 5,
          receivedQuantity: 5,
          unitCost: new Decimal('4.00'),
        },
      ],
      receipts: [],
    });
    const received = await service.receive(
      'po-new',
      { receiptId: 'rec-1', items: [{ productId: 'prod-1', quantity: 5 }] },
      'actor-1',
    );
    expect(received.status).toBe(PurchaseOrderStatus.RECEIVED);
    expect(inventory.receivePurchaseStock).toHaveBeenCalled();
  });

  it('covers view filters, receipt replays, conflicts, over-delivery, and cancel edge cases', async () => {
    tx.purchaseOrder.findMany.mockResolvedValue([]);
    await service.findAll({
      view: 'received',
      storeId: 's-1',
      branchId: 'b-1',
    });
    await service.findAll({ view: 'cancelled', offset: 5, limit: 5 });
    await service.findAll({});

    tx.$queryRaw.mockResolvedValueOnce([]);
    await expect(
      service.create(
        {
          orderNumber: 'PO-X',
          branchId: 'b-archived',
          supplierId: 's-1',
          items: [{ productId: 'p-1', quantity: 1, unitCost: 1 }],
        },
        'u-1',
      ),
    ).rejects.toBeInstanceOf(BadRequestException);

    tx.$queryRaw
      .mockResolvedValueOnce([{ storeId: 's-1' }])
      .mockResolvedValueOnce([]);
    tx.supplier.findFirst.mockResolvedValueOnce({ id: 's-1' });
    await expect(
      service.create(
        {
          orderNumber: 'PO-Y',
          branchId: 'b-1',
          supplierId: 's-1',
          items: [{ productId: 'p-inactive', quantity: 1, unitCost: 1 }],
        },
        'u-1',
      ),
    ).rejects.toBeInstanceOf(BadRequestException);

    // Idempotent receipt replay
    tx.$queryRaw.mockResolvedValueOnce([{ id: 'po-1' }]);
    tx.purchaseReceipt.findUnique.mockResolvedValueOnce({
      id: 'rec-1',
      purchaseOrderId: 'po-1',
      items: [{ productId: 'p-1', quantity: 2 }],
    });
    tx.purchaseOrder.findUniqueOrThrow.mockResolvedValueOnce({
      id: 'po-1',
      status: PurchaseOrderStatus.PARTIALLY_RECEIVED,
      items: [
        {
          productId: 'p-1',
          quantity: 5,
          receivedQuantity: 2,
          unitCost: new Decimal('3.00'),
        },
      ],
      receipts: [],
    });
    await expect(
      service.receive(
        'po-1',
        { receiptId: 'rec-1', items: [{ productId: 'p-1', quantity: 2 }] },
        'u-1',
      ),
    ).resolves.toMatchObject({ id: 'po-1', remainingQuantity: 3 });

    // Mismatched receiptId replay
    tx.$queryRaw.mockResolvedValueOnce([{ id: 'po-1' }]);
    tx.purchaseReceipt.findUnique.mockResolvedValueOnce({
      id: 'rec-1',
      purchaseOrderId: 'po-other',
      items: [{ productId: 'p-1', quantity: 2 }],
    });
    await expect(
      service.receive(
        'po-1',
        { receiptId: 'rec-1', items: [{ productId: 'p-1', quantity: 2 }] },
        'u-1',
      ),
    ).rejects.toBeInstanceOf(ConflictException);

    // Already RECEIVED order
    tx.$queryRaw.mockResolvedValueOnce([{ id: 'po-1' }]);
    tx.purchaseReceipt.findUnique.mockResolvedValueOnce(null);
    tx.purchaseOrder.findUniqueOrThrow.mockResolvedValueOnce({
      id: 'po-1',
      status: PurchaseOrderStatus.RECEIVED,
      items: [],
    });
    await expect(
      service.receive(
        'po-1',
        { receiptId: 'rec-2', items: [{ productId: 'p-1', quantity: 1 }] },
        'u-1',
      ),
    ).rejects.toBeInstanceOf(ConflictException);

    // Quantity exceeds remaining
    tx.$queryRaw.mockResolvedValueOnce([{ id: 'po-1' }]);
    tx.purchaseReceipt.findUnique.mockResolvedValueOnce(null);
    tx.purchaseOrder.findUniqueOrThrow.mockResolvedValueOnce({
      id: 'po-1',
      status: PurchaseOrderStatus.ORDERED,
      items: [{ productId: 'p-1', quantity: 2, receivedQuantity: 0 }],
    });
    await expect(
      service.receive(
        'po-1',
        { receiptId: 'rec-3', items: [{ productId: 'p-1', quantity: 5 }] },
        'u-1',
      ),
    ).rejects.toBeInstanceOf(BadRequestException);

    // Partial delivery + duplicate claim conflict
    tx.$queryRaw.mockResolvedValueOnce([{ id: 'po-1' }]);
    tx.purchaseReceipt.findUnique.mockResolvedValueOnce(null);
    tx.purchaseOrder.findUniqueOrThrow.mockResolvedValueOnce({
      id: 'po-1',
      branchId: 'b-1',
      status: PurchaseOrderStatus.ORDERED,
      items: [{ productId: 'p-1', quantity: 5, receivedQuantity: 0 }],
    });
    tx.purchaseReceipt.createMany.mockResolvedValueOnce({ count: 0 });
    await expect(
      service.receive(
        'po-1',
        { receiptId: 'rec-4', items: [{ productId: 'p-1', quantity: 2 }] },
        'u-1',
      ),
    ).rejects.toBeInstanceOf(ConflictException);

    // Cancel edge cases: missing, already cancelled (idempotent), already received
    tx.$queryRaw.mockResolvedValueOnce([]);
    await expect(service.cancel('missing', {}, 'u-1')).rejects.toBeInstanceOf(
      NotFoundException,
    );

    tx.$queryRaw.mockResolvedValueOnce([{ id: 'po-c' }]);
    tx.purchaseOrder.findUniqueOrThrow
      .mockResolvedValueOnce({
        id: 'po-c',
        status: PurchaseOrderStatus.CANCELLED,
        items: [],
      })
      .mockResolvedValueOnce({
        id: 'po-c',
        status: PurchaseOrderStatus.CANCELLED,
        items: [],
        receipts: [],
      });
    await expect(service.cancel('po-c', {}, 'u-1')).resolves.toMatchObject({
      status: PurchaseOrderStatus.CANCELLED,
    });

    tx.$queryRaw.mockResolvedValueOnce([{ id: 'po-r' }]);
    tx.purchaseOrder.findUniqueOrThrow.mockResolvedValueOnce({
      id: 'po-r',
      status: PurchaseOrderStatus.RECEIVED,
      items: [],
    });
    await expect(service.cancel('po-r', {}, 'u-1')).rejects.toBeInstanceOf(
      ConflictException,
    );
  });

  it('recalculates Weighted Average Cost (WAC) on product when receiving a PO', async () => {
    const mockTx = tx as unknown as Record<string, Record<string, jest.Mock>>;
    mockTx.inventoryStock = {
      aggregate: jest.fn().mockResolvedValueOnce({ _sum: { quantity: 10 } }),
    };
    mockTx.product = {
      findUnique: jest
        .fn()
        .mockResolvedValueOnce({ cost: new Decimal('10.00') }),
      update: jest.fn().mockResolvedValueOnce({}),
    };
    tx.$queryRaw.mockResolvedValueOnce([{ id: 'po-wac' }]);
    tx.purchaseReceipt.findUnique.mockResolvedValueOnce(null);
    tx.purchaseOrder.findUniqueOrThrow.mockResolvedValueOnce({
      id: 'po-wac',
      branchId: 'b-1',
      status: PurchaseOrderStatus.ORDERED,
      items: [
        {
          productId: 'p-1',
          quantity: 10,
          receivedQuantity: 0,
          unitCost: new Decimal('20.00'),
        },
      ],
    });
    tx.purchaseReceipt.createMany.mockResolvedValueOnce({ count: 1 });
    tx.purchaseOrder.update.mockResolvedValueOnce({
      id: 'po-wac',
      orderNumber: 'PO-WAC',
      branchId: 'b-1',
      status: PurchaseOrderStatus.RECEIVED,
      items: [
        {
          productId: 'p-1',
          quantity: 10,
          receivedQuantity: 10,
          unitCost: new Decimal('20.00'),
        },
      ],
      receipts: [],
    });

    await service.receive(
      'po-wac',
      { receiptId: 'rec-wac', items: [{ productId: 'p-1', quantity: 10 }] },
      'u-1',
    );

    // (10 * 10.00 + 10 * 20.00) / 20 = 15.00
    expect(mockTx.product.update).toHaveBeenCalledWith({
      where: { id: 'p-1' },
      data: { cost: '15.00' },
    });
  });

  it('batch-generates purchase orders grouped by preferred/fallback supplier for low-stock items', async () => {
    const mockTx = tx as Record<string, any>;
    mockTx.branch = {
      findFirst: jest
        .fn()
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({ id: 'b-1', name: 'Central', storeId: 's-1' }),
    };
    mockTx.inventoryStock = {
      findMany: jest.fn().mockResolvedValue([
        {
          productId: 'p-1',
          quantity: 3,
          product: { id: 'p-1', cost: 4.5, preferredSupplierId: 'sup-1' },
        },
        {
          productId: 'p-2',
          quantity: 50,
          product: { id: 'p-2', cost: 3.0, preferredSupplierId: 'sup-1' },
        },
        {
          productId: 'p-3',
          quantity: 2,
          product: { id: 'p-3', cost: 2.0, preferredSupplierId: null },
        },
      ]),
    };
    mockTx.inventoryReorderRule = {
      findMany: jest
        .fn()
        .mockResolvedValue([{ productId: 'p-1', minimum: 5, target: 15 }]),
    };
    tx.supplier.findFirst.mockResolvedValueOnce({
      id: 'sup-1',
      name: 'Roaster',
    });
    tx.purchaseOrder.create.mockResolvedValueOnce({
      id: 'po-auto-1',
      orderNumber: 'PO-AUTO-1',
      status: PurchaseOrderStatus.ORDERED,
      branch: { id: 'b-1', name: 'Central', storeId: 's-1' },
      supplier: { id: 'sup-1', name: 'Roaster' },
      createdAt: new Date(),
      items: [
        { quantity: 12, receivedQuantity: 0, unitCost: new Decimal('4.50') },
      ],
    });

    await expect(
      service.generateLowStockOrders({ branchId: 'b-missing' }, 'u-1'),
    ).rejects.toBeInstanceOf(BadRequestException);

    const result = await service.generateLowStockOrders(
      { branchId: 'b-1' },
      'u-1',
    );
    expect(result.createdCount).toBe(1);
    expect(result.skippedCount).toBe(1);
    expect(result.orders[0].totalAmount).toBe('54.00');
  });

  it('aggregates supplier scorecard metrics including fulfillment and on-time rate', async () => {
    const orderedAt = new Date('2026-07-01T00:00:00.000Z');
    const receivedOnTime = new Date('2026-07-03T00:00:00.000Z');
    const receivedLate = new Date('2026-07-10T00:00:00.000Z');
    prisma.purchaseOrder.findMany.mockResolvedValueOnce([
      {
        status: PurchaseOrderStatus.RECEIVED,
        createdAt: orderedAt,
        supplier: { id: 'sup-1', name: 'Roaster', leadTimeDays: 3 },
        items: [
          { quantity: 10, receivedQuantity: 10, unitCost: new Decimal('5.00') },
        ],
        receipts: [{ createdAt: receivedOnTime }],
      },
      {
        status: PurchaseOrderStatus.RECEIVED,
        createdAt: orderedAt,
        supplier: { id: 'sup-1', name: 'Roaster', leadTimeDays: 3 },
        items: [
          { quantity: 10, receivedQuantity: 8, unitCost: new Decimal('5.00') },
        ],
        receipts: [{ createdAt: receivedLate }],
      },
    ]);

    const rows = await service.supplierScorecard('s-1');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toEqual({
      supplierId: 'sup-1',
      supplierName: 'Roaster',
      leadTimeDays: 3,
      orderCount: 2,
      openOrders: 0,
      cancelledOrders: 0,
      totalSpend: 100,
      fulfillmentPct: 90,
      onTimeRatePct: 50,
    });
  });
});
