import { transactionMock } from '../../test/unit-fixtures';
import { BadRequestException } from '@nestjs/common';
import { Decimal } from '@prisma/client/runtime/client';
import { PUBLIC_USER_SELECT } from '../common/constants/prisma-selects';
import { PaymentMethod, SalesOrderStatus } from '../generated/prisma/enums';
import { InventoryDomainService } from '../inventory/inventory-domain.service';
import { PrismaService } from '../prisma/prisma.service';
import { StatisticsService } from '../statistics/statistics.service';
import { SalesOrdersService } from './sales-orders.service';

jest.mock('../prisma/prisma.service', () => ({
  PrismaService: class PrismaService {},
}));

describe('SalesOrdersService', () => {
  function completedOrders() {
    return [
      {
        status: SalesOrderStatus.COMPLETED,
        _count: { _all: 2 },
        _sum: {
          totalAmount: new Decimal('41.50'),
          refundedAmount: new Decimal('5.00'),
        },
      },
    ];
  }

  function arrange() {
    const tx = {
      $queryRaw: jest.fn(),
      $executeRaw: jest.fn(),
      activityEvent: { create: jest.fn() },
      salesOrderPayment: { findMany: jest.fn().mockResolvedValue([]) },
      giftCard: {
        create: jest.fn(),
        findUnique: jest.fn(),
        update: jest.fn(),
      },
      salesRefund: { findUnique: jest.fn(), createMany: jest.fn() },
      salesRefundLine: { createMany: jest.fn() },
      giftCardTransaction: {
        create: jest.fn(),
        findMany: jest.fn().mockResolvedValue([]),
      },
      customerPointEntry: {
        create: jest.fn(),
        createMany: jest.fn(),
        findMany: jest.fn().mockResolvedValue([]),
      },
      branch: {
        findUnique: jest.fn(),
      },
      customer: {
        findUnique: jest.fn(),
      },
      product: {
        findMany: jest.fn(),
      },
      store: {
        findUniqueOrThrow: jest.fn(),
      },
      inventoryStock: {
        findMany: jest.fn(),
      },
      salesOrder: {
        create: jest.fn(),
        findUniqueOrThrow: jest.fn(),
        update: jest.fn(),
        delete: jest.fn(),
      },
    };

    type MockPrismaService = {
      $transaction: jest.Mock;
      salesOrder: {
        findMany: jest.Mock;
        findUnique: jest.Mock;
        findUniqueOrThrow: jest.Mock;
        groupBy: jest.Mock;
      };
    };

    const prisma: MockPrismaService = {
      $transaction: transactionMock(tx),
      salesOrder: {
        findMany: jest.fn(),
        findUnique: jest.fn(),
        findUniqueOrThrow: jest.fn(),
        groupBy: jest.fn(),
      },
    };

    const inventoryDomainService = {
      recordMovement: jest.fn(),
      deductStockBatch: jest.fn(),
      restoreStockBatch: jest.fn(),
    };

    const statisticsService = {
      syncMetrics: jest.fn(),
    };

    tx.giftCardTransaction.findMany.mockResolvedValue([]);
    tx.store.findUniqueOrThrow.mockResolvedValue({
      taxRate: new Decimal(0),
      taxInclusive: false,
      pointsEarnAmount: new Decimal(0),
      pointValue: new Decimal(1),
    });
    tx.customerPointEntry.findMany.mockResolvedValue([]);
    inventoryDomainService.deductStockBatch.mockResolvedValue(undefined);
    inventoryDomainService.restoreStockBatch.mockResolvedValue(undefined);
    const service = new SalesOrdersService(
      prisma as unknown as PrismaService,
      inventoryDomainService as unknown as InventoryDomainService,
      statisticsService as unknown as StatisticsService,
    );

    const validBranch = {
      id: 'branch-1',
      storeId: 'store-1',
      name: 'Main Branch',
    };
    const validProduct = {
      id: 'prod-1',
      storeId: 'store-1',
      name: 'Coffee Beans',
      price: 15.5,
      isActive: true,
    };

    return {
      tx,
      prisma,
      inventoryDomainService,
      statisticsService,
      validBranch,
      validProduct,
      service,
    };
  }
  type Fixture = ReturnType<typeof arrange>;
  let tx: Fixture['tx'];
  let prisma: Fixture['prisma'];
  let inventoryDomainService: Fixture['inventoryDomainService'];
  let statisticsService: Fixture['statisticsService'];
  let validBranch: Fixture['validBranch'];
  let validProduct: Fixture['validProduct'];
  let service: Fixture['service'];
  beforeEach(() => {
    ({
      tx,
      prisma,
      inventoryDomainService,
      statisticsService,
      validBranch,
      validProduct,
      service,
    } = arrange());
  });

  it('includes the store name and sales ledger for a receipt without exposing private user fields', async () => {
    const order = { id: 'so-1', store: { name: 'Nimble Retail' } };
    prisma.salesOrder.findUniqueOrThrow.mockResolvedValue(order);

    await expect(service.findOne(order.id)).resolves.toBe(order);
    expect(prisma.salesOrder.findUniqueOrThrow).toHaveBeenCalledWith({
      where: { id: order.id },
      include: {
        items: { include: { product: true } },
        payments: { orderBy: { createdAt: 'asc' } },
        promoCode: {
          select: { code: true, type: true, value: true, minOrderAmount: true },
        },
        customer: true,
        branch: true,
        store: { select: { name: true, timezone: true, currency: true } },
        user: { select: PUBLIC_USER_SELECT },
        stockMovements: true,
        refunds: {
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          include: { items: true, user: { select: PUBLIC_USER_SELECT } },
        },
      },
    });
  });

  it.each([9, 9.99, 10.01])(
    'rejects split amount %s before writing a sale or stock',
    async (amount) => {
      tx.branch.findUnique.mockResolvedValueOnce(validBranch);
      tx.product.findMany.mockResolvedValueOnce([validProduct]);
      await expect(
        service.create(
          {
            orderNumber: 'split',
            storeId: validBranch.storeId,
            branchId: validBranch.id,
            items: [
              { productId: validProduct.id, quantity: 3, unitPrice: 3.3333 },
            ],
            payments: [{ method: PaymentMethod.CASH, amount }],
          },
          'operator',
        ),
      ).rejects.toThrow(
        `Split payment total (${amount.toFixed(2)}) must match order total (10.00)`,
      );
      expect(tx.salesOrder.create).not.toHaveBeenCalled();
      expect(inventoryDomainService.deductStockBatch).not.toHaveBeenCalled();
      expect(tx.activityEvent.create).not.toHaveBeenCalled();
    },
  );

  it('creates a DRAFT sales order without deducting stock or syncing metrics', async () => {
    tx.branch.findUnique.mockResolvedValue(validBranch);
    tx.product.findMany.mockResolvedValue([validProduct]);
    tx.salesOrder.create.mockResolvedValue({
      id: 'so-1',
      status: SalesOrderStatus.DRAFT,
    });

    const result = await service.create(
      {
        orderNumber: 'SO-1001',
        status: SalesOrderStatus.DRAFT,
        storeId: 'store-1',
        branchId: 'branch-1',
        items: [{ productId: 'prod-1', quantity: 2 }],
      },
      'user-1',
    );

    expect(result.id).toBe('so-1');
    expect(inventoryDomainService.deductStockBatch).not.toHaveBeenCalled();
    expect(statisticsService.syncMetrics).not.toHaveBeenCalled();
    expect(tx.activityEvent.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        action: 'SALE_CREATED',
        subjectId: 'so-1',
        actorId: 'user-1',
      }) as unknown,
    });
  });

  it('creates a COMPLETED sales order, deducts stock via batch decrement and syncs statistics', async () => {
    tx.branch.findUnique.mockResolvedValue(validBranch);
    tx.product.findMany.mockResolvedValue([validProduct]);
    tx.salesOrder.create.mockResolvedValue({
      id: 'so-1',
      status: SalesOrderStatus.COMPLETED,
    });

    await service.create(
      {
        orderNumber: 'SO-1002',
        status: SalesOrderStatus.COMPLETED,
        storeId: 'store-1',
        branchId: 'branch-1',
        items: [{ productId: 'prod-1', quantity: 3 }],
      },
      'user-1',
    );

    expect(inventoryDomainService.deductStockBatch).toHaveBeenCalledWith(
      tx,
      expect.arrayContaining([
        expect.objectContaining({
          productId: 'prod-1',
          quantity: 3,
        }),
      ]),
      'branch-1',
      'so-1',
      'user-1',
      'Sales order SO-1002',
    );
    expect(statisticsService.syncMetrics).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({
        revenue: 46.5,
        orderCount: 1,
        unitsSold: 3,
      }),
    );
  });

  it('handles duplicate product IDs in order items by fetching unique products and delegating to deductStockBatch', async () => {
    tx.branch.findUnique.mockResolvedValue(validBranch);
    tx.product.findMany.mockResolvedValue([validProduct]);
    tx.salesOrder.create.mockResolvedValue({
      id: 'so-dup',
      status: SalesOrderStatus.COMPLETED,
    });

    await service.create(
      {
        orderNumber: 'SO-1003',
        status: SalesOrderStatus.COMPLETED,
        storeId: 'store-1',
        branchId: 'branch-1',
        items: [
          { productId: 'prod-1', quantity: 2 },
          { productId: 'prod-1', quantity: 3 },
        ],
      },
      'user-1',
    );

    expect(tx.product.findMany).toHaveBeenCalledWith({
      where: { id: { in: ['prod-1'] } },
      select: {
        id: true,
        name: true,
        storeId: true,
        price: true,
        cost: true,
        isActive: true,
        archivedAt: true,
      },
    });
    expect(inventoryDomainService.deductStockBatch).toHaveBeenCalledWith(
      tx,
      expect.arrayContaining([
        expect.objectContaining({ productId: 'prod-1', quantity: 2 }),
        expect.objectContaining({ productId: 'prod-1', quantity: 3 }),
      ]),
      'branch-1',
      'so-dup',
      'user-1',
      'Sales order SO-1003',
    );
  });

  it('rejects order if stock deduction fails (insufficient stock / race condition)', async () => {
    tx.branch.findUnique.mockResolvedValue(validBranch);
    tx.product.findMany.mockResolvedValue([validProduct]);
    tx.salesOrder.create.mockResolvedValue({
      id: 'so-1004',
      status: SalesOrderStatus.COMPLETED,
    });
    inventoryDomainService.deductStockBatch.mockRejectedValueOnce(
      new BadRequestException('Insufficient stock to complete operation'),
    );

    await expect(
      service.create(
        {
          orderNumber: 'SO-1004',
          status: SalesOrderStatus.COMPLETED,
          storeId: 'store-1',
          branchId: 'branch-1',
          items: [{ productId: 'prod-1', quantity: 5 }],
        },
        'user-1',
      ),
    ).rejects.toThrow('Insufficient stock to complete operation');
  });

  it('rejects order if product does not belong to specified store', async () => {
    tx.branch.findUnique.mockResolvedValue(validBranch);
    tx.product.findMany.mockResolvedValue([
      { ...validProduct, storeId: 'other-store' },
    ]);

    await expect(
      service.create(
        {
          orderNumber: 'SO-1005',
          storeId: 'store-1',
          branchId: 'branch-1',
          items: [{ productId: 'prod-1', quantity: 1 }],
        },
        'user-1',
      ),
    ).rejects.toThrow('Product Coffee Beans does not belong to store store-1');
  });

  it('rejects order if branch does not belong to specified store', async () => {
    tx.branch.findUnique.mockResolvedValue({
      ...validBranch,
      storeId: 'other-store',
    });

    await expect(
      service.create(
        {
          orderNumber: 'SO-1006',
          storeId: 'store-1',
          branchId: 'branch-1',
          items: [{ productId: 'prod-1', quantity: 1 }],
        },
        'user-1',
      ),
    ).rejects.toThrow('Branch does not belong to specified store');
  });

  it('rejects a new draft in an archived branch', async () => {
    tx.branch.findUnique.mockResolvedValue({
      ...validBranch,
      archivedAt: new Date(),
    });

    await expect(
      service.create(
        {
          orderNumber: 'SO-ARCHIVED',
          storeId: validBranch.storeId,
          branchId: validBranch.id,
          status: SalesOrderStatus.DRAFT,
          items: [{ productId: validProduct.id, quantity: 1 }],
        },
        'user-1',
      ),
    ).rejects.toThrow('Archived branches cannot accept new orders');
    expect(tx.salesOrder.create).not.toHaveBeenCalled();
  });

  it('rejects approval of an empty draft without deducting stock', async () => {
    tx.salesOrder.findUniqueOrThrow.mockResolvedValue({
      status: SalesOrderStatus.DRAFT,
      items: [],
    });

    await expect(
      service.update(
        'order-1',
        { status: SalesOrderStatus.COMPLETED },
        'user-1',
      ),
    ).rejects.toThrow('Sales order requires at least one item');
    expect(inventoryDomainService.deductStockBatch).not.toHaveBeenCalled();
    expect(tx.salesOrder.update).not.toHaveBeenCalled();
  });

  it('approves order from DRAFT to COMPLETED by verifying transition, deducting stock batch and syncing stats', async () => {
    const draftOrder = {
      id: 'so-draft',
      orderNumber: 'SO-999',
      status: SalesOrderStatus.DRAFT,
      totalAmount: 31,
      branchId: 'branch-1',
      userId: 'user-1',
      customerId: null,
      items: [{ productId: 'prod-1', quantity: 2, product: validProduct }],
      payments: [],
    };
    tx.salesOrder.findUniqueOrThrow.mockResolvedValue(draftOrder);
    tx.salesOrder.update.mockResolvedValue({
      ...draftOrder,
      status: SalesOrderStatus.COMPLETED,
    });

    await service.update(
      'so-draft',
      { status: SalesOrderStatus.COMPLETED },
      'manager-1',
    );

    expect(inventoryDomainService.deductStockBatch).toHaveBeenCalledWith(
      tx,
      expect.arrayContaining([
        expect.objectContaining({ productId: 'prod-1', quantity: 2 }),
      ]),
      'branch-1',
      'so-draft',
      'manager-1',
      'Approved sales order SO-999',
    );
    expect(statisticsService.syncMetrics).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({
        revenue: 31,
        orderCount: 1,
        unitsSold: 2,
      }),
    );
  });

  it('cancels COMPLETED order by restoring stock batch with RETURN movements and reversing stats', async () => {
    const completedOrder = {
      id: 'so-completed',
      orderNumber: 'SO-888',
      status: SalesOrderStatus.COMPLETED,
      totalAmount: 31,
      refundedAmount: 10,
      branchId: 'branch-1',
      userId: 'user-1',
      customerId: null,
      items: [
        {
          productId: 'prod-1',
          quantity: 2,
          refundedQuantity: 1,
          product: validProduct,
        },
      ],
    };
    tx.salesOrder.findUniqueOrThrow.mockResolvedValue(completedOrder);
    tx.salesOrder.update.mockResolvedValue({
      ...completedOrder,
      status: SalesOrderStatus.CANCELLED,
    });

    await service.update(
      'so-completed',
      { status: SalesOrderStatus.CANCELLED },
      'manager-1',
    );

    expect(inventoryDomainService.restoreStockBatch).toHaveBeenCalledWith(
      tx,
      expect.arrayContaining([
        expect.objectContaining({ productId: 'prod-1', quantity: 1 }),
      ]),
      'branch-1',
      'so-completed',
      'manager-1',
      'CANCELLED sales order SO-888',
    );
    expect(statisticsService.syncMetrics).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({
        revenue: -21,
        orderCount: -1,
        unitsSold: -1,
        productReturnCount: 1,
      }),
    );
  });

  it('rejects invalid state transitions', async () => {
    const cancelledOrder = {
      id: 'so-cancelled',
      status: SalesOrderStatus.CANCELLED,
      items: [],
    };
    tx.salesOrder.findUniqueOrThrow.mockResolvedValue(cancelledOrder);

    await expect(
      service.update(
        'so-cancelled',
        { status: SalesOrderStatus.COMPLETED },
        'manager-1',
      ),
    ).rejects.toThrow(BadRequestException);
  });

  it('restores stock batch when removing a COMPLETED order', async () => {
    const completedOrder = {
      id: 'so-del',
      orderNumber: 'SO-DEL-1',
      status: SalesOrderStatus.COMPLETED,
      totalAmount: 15.5,
      refundedAmount: 0,
      branchId: 'branch-1',
      userId: 'user-1',
      items: [{ productId: 'prod-1', quantity: 1, refundedQuantity: 0 }],
    };
    tx.salesOrder.findUniqueOrThrow.mockResolvedValue(completedOrder);
    tx.salesOrder.delete.mockResolvedValue(completedOrder);

    await service.remove('so-del', 'owner-1');

    expect(inventoryDomainService.restoreStockBatch).toHaveBeenCalledWith(
      tx,
      expect.arrayContaining([
        expect.objectContaining({ productId: 'prod-1', quantity: 1 }),
      ]),
      'branch-1',
      'so-del',
      'owner-1',
      'Deleted sales order SO-DEL-1',
    );
    expect(statisticsService.syncMetrics).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({
        revenue: -15.5,
        orderCount: -1,
        unitsSold: -1,
        productReturnCount: 1,
      }),
    );
  });

  describe('findAll', () => {
    it('applies filters and pagination correctly', async () => {
      prisma.salesOrder.findMany.mockResolvedValue([]);

      await service.findAll({
        storeId: 'store-1',
        branchId: 'branch-1',
        search: ' SO-100 ',
        status: SalesOrderStatus.REFUNDED,
        limit: 10,
        page: 2,
      });

      expect(prisma.salesOrder.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            storeId: 'store-1',
            branchId: 'branch-1',
            status: SalesOrderStatus.REFUNDED,
            OR: [
              { orderNumber: { contains: 'SO-100', mode: 'insensitive' } },
              {
                customer: { name: { contains: 'SO-100', mode: 'insensitive' } },
              },
            ],
          },
          take: 10,
          skip: 10,
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        }),
      );
    });

    it('bounds the first page when pagination is omitted', async () => {
      prisma.salesOrder.findMany.mockResolvedValue([]);

      await service.findAll();

      expect(prisma.salesOrder.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {},
          take: 50,
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        }),
      );
    });
  });

  it('summarizes completed sales and keeps empty draft counts at zero', async () => {
    prisma.salesOrder.groupBy.mockResolvedValueOnce(completedOrders());

    await expect(service.summarize()).resolves.toEqual({
      completedTotal: '36.5',
      completedCount: 2,
      draftCount: 0,
    });
    expect(prisma.salesOrder.findMany).not.toHaveBeenCalled();
  });

  it('reports matching orders for the inclusive Bangkok date range, with refund amounts', async () => {
    prisma.salesOrder.findMany.mockResolvedValue([
      {
        orderNumber: 'SO-9',
        createdAt: new Date('2026-07-01T12:00:00Z'),
        status: SalesOrderStatus.REFUNDED,
        subtotal: new Decimal('12.50'),
        discountAmount: new Decimal('0.82'),
        taxAmount: new Decimal('0.82'),
        totalAmount: new Decimal('12.50'),
        branch: { name: 'Riverside' },
        customer: null,
      },
    ]);

    const report = await service.report({
      startDate: '2026-07-01',
      endDate: '2026-07-01',
      branchId: 'riverside',
      status: SalesOrderStatus.REFUNDED,
    });
    expect(prisma.salesOrder.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          branchId: 'riverside',
          status: SalesOrderStatus.REFUNDED,
          createdAt: {
            gte: new Date('2026-06-30T17:00:00Z'),
            lt: new Date('2026-07-01T17:00:00Z'),
          },
        },
      }),
    );
    expect(report[0]).toEqual(
      expect.objectContaining({
        branchName: 'Riverside',
        customerName: '',
        subtotal: '12.50',
        discountAmount: '0.82',
        taxAmount: '0.82',
        totalAmount: '12.50',
        refundAmount: '12.50',
      }),
    );
  });

  it.each([true, false])(
    'restricts customer search and CSV output with includeCustomer=%s',
    async (includeCustomer) => {
      prisma.salesOrder.findMany.mockResolvedValueOnce([
        {
          id: 's1',
          orderNumber: '=123',
          status: 'COMPLETED',
          branch: { name: 'Store' },
          customer: { name: 'Tea "Club"' },
          subtotal: 5,
          discountAmount: 0,
          taxAmount: 0,
          totalAmount: 5,
          refundedAmount: 0,
          paymentMethod: 'CASH',
          createdAt: new Date(0),
        },
      ]);
      const stream = service.streamReportCsv(
        { startDate: '2024-02-29', endDate: '2024-02-29', search: 'tea' },
        includeCustomer,
      );
      let csv = '';
      for await (const chunk of stream) csv += String(chunk);
      const [args] = prisma.salesOrder.findMany.mock.calls[0] as [
        {
          select: { customer: unknown };
          where: { OR: unknown[] };
        },
      ];
      expect(args.select.customer).toEqual(
        includeCustomer ? { select: { name: true } } : false,
      );
      expect(args.where.OR).toHaveLength(includeCustomer ? 2 : 1);
      expect(csv).toContain("'=123");
      expect(csv.includes('Tea ""Club""')).toBe(includeCustomer);
    },
  );

  it('continues after a full CSV page without repeating the cursor row', async () => {
    const rows = Array.from({ length: 500 }, (_, i) => ({
      id: String(i),
      orderNumber: 'SO-' + i,
      status: 'COMPLETED',
      branch: null,
      customer: null,
      subtotal: 5,
      discountAmount: 0,
      taxAmount: 0,
      totalAmount: 5,
      refundedAmount: 0,
      paymentMethod: 'CASH',
      createdAt: new Date(0),
    }));
    prisma.salesOrder.findMany
      .mockResolvedValueOnce(rows)
      .mockResolvedValueOnce([]);
    const stream = service.streamReportCsv(
      { startDate: '2024-02-29', endDate: '2024-02-29' },
      true,
    );
    let csv = '';
    for await (const chunk of stream) csv += String(chunk);
    expect(csv.trimEnd().split('\n')).toHaveLength(501);
    expect(prisma.salesOrder.findMany).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ cursor: { id: '499' }, skip: 1 }),
    );
  });

  it('lists orders with filters, summarizes totals, and finds a single order', async () => {
    prisma.salesOrder.groupBy.mockResolvedValueOnce(completedOrders());
    const order = { id: 'o-1', orderNumber: 'SO-1', totalAmount: '50.00' };
    prisma.salesOrder.findMany.mockResolvedValueOnce([order]);
    prisma.salesOrder.findUniqueOrThrow.mockResolvedValueOnce(order);

    await expect(
      service.findAll({
        storeId: 'store-1',
        branchId: 'branch-1',
        status: SalesOrderStatus.COMPLETED,
        search: 'SO-1',
        page: 1,
        limit: 20,
      }),
    ).resolves.toEqual([order]);
    await expect(service.findOne('o-1')).resolves.toBe(order);
    await expect(service.summarize()).resolves.toMatchObject({
      completedCount: 2,
      draftCount: 0,
    });
    await expect(
      service.report({ startDate: '2026-07-10', endDate: '2026-07-01' }),
    ).rejects.toThrow();
  });

  it('covers refund replays, conflicts, partial/full refunds, and updateDraftItems', async () => {
    const now = new Date('2026-06-01T12:00:00.000Z');
    const order = {
      id: 'o-1',
      orderNumber: 'SO-1',
      storeId: 's-1',
      branchId: 'b-1',
      status: SalesOrderStatus.COMPLETED,
      updatedAt: now,
      totalAmount: new Decimal('20.00'),
      refundedAmount: new Decimal('0.00'),
      items: [
        {
          id: 'item-1',
          productId: 'p-1',
          quantity: 2,
          refundedQuantity: 0,
          unitPrice: new Decimal('10.00'),
          lineTotal: new Decimal('20.00'),
        },
      ],
    };

    const mockTx = tx as unknown as Record<string, Record<string, jest.Mock>>;
    mockTx.salesRefund = {
      findUnique: jest.fn(),
      createMany: jest.fn(),
    };
    mockTx.salesRefundLine = { createMany: jest.fn() };

    // 1. Refund idempotent replay
    tx.salesOrder.findUniqueOrThrow
      .mockResolvedValueOnce(order)
      .mockResolvedValueOnce(order);
    mockTx.salesRefund.findUnique.mockResolvedValueOnce({
      id: 'ref-1',
      salesOrderId: 'o-1',
      items: [{ salesOrderItemId: 'item-1', quantity: 1 }],
    });
    await expect(
      service.refund(
        'o-1',
        {
          refundId: 'ref-1',
          items: [{ salesOrderItemId: 'item-1', quantity: 1 }],
        },
        'mgr-1',
      ),
    ).resolves.toBe(order);

    // 2. Refund reference conflict
    tx.salesOrder.findUniqueOrThrow.mockResolvedValueOnce(order);
    mockTx.salesRefund.findUnique.mockResolvedValueOnce({
      id: 'ref-1',
      salesOrderId: 'o-other',
      items: [],
    });
    await expect(
      service.refund(
        'o-1',
        {
          refundId: 'ref-1',
          items: [{ salesOrderItemId: 'item-1', quantity: 1 }],
        },
        'mgr-1',
      ),
    ).rejects.toThrow('refund reference');

    // 3. Refund non-completed order
    tx.salesOrder.findUniqueOrThrow.mockResolvedValueOnce({
      ...order,
      status: SalesOrderStatus.DRAFT,
    });
    mockTx.salesRefund.findUnique.mockResolvedValueOnce(null);
    await expect(
      service.refund(
        'o-1',
        {
          refundId: 'ref-2',
          items: [{ salesOrderItemId: 'item-1', quantity: 1 }],
        },
        'mgr-1',
      ),
    ).rejects.toThrow('Only completed sales');

    // 4. Partial refund success
    tx.salesOrder.findUniqueOrThrow.mockResolvedValueOnce(order);
    mockTx.salesRefund.findUnique.mockResolvedValueOnce(null);
    mockTx.salesRefund.createMany.mockResolvedValueOnce({ count: 1 });
    tx.salesOrder.update.mockResolvedValueOnce({
      ...order,
      status: SalesOrderStatus.COMPLETED,
    });
    await expect(
      service.refund(
        'o-1',
        {
          refundId: 'ref-3',
          items: [{ salesOrderItemId: 'item-1', quantity: 1 }],
        },
        'mgr-1',
      ),
    ).resolves.toMatchObject({ status: SalesOrderStatus.COMPLETED });

    // 5. updateDraftItems: stale updatedAt conflict
    const draft = {
      ...order,
      status: SalesOrderStatus.DRAFT,
      promoCodeId: null,
      pointsRedeemed: 0,
      pointValue: new Decimal(1),
      discountAmount: new Decimal(0),
      manualDiscount: new Decimal(0),
      taxRate: new Decimal(0),
    };
    tx.salesOrder.findUniqueOrThrow.mockResolvedValueOnce(draft);
    await expect(
      service.updateDraftItems(
        'o-1',
        {
          updatedAt: '2026-06-01T13:00:00.000Z',
          items: [{ id: 'item-1', productId: 'p-1', quantity: 2 }],
        },
        'mgr-1',
        'MANAGER',
      ),
    ).rejects.toThrow('changed');

    // 6. updateDraftItems: duplicate IDs & changed product & manager delete forbidden
    tx.salesOrder.findUniqueOrThrow.mockResolvedValueOnce(draft);
    await expect(
      service.updateDraftItems(
        'o-1',
        {
          updatedAt: now.toISOString(),
          items: [
            { id: 'item-1', productId: 'p-1', quantity: 1 },
            { id: 'item-1', productId: 'p-1', quantity: 1 },
          ],
        },
        'mgr-1',
        'MANAGER',
      ),
    ).rejects.toThrow('unique');

    tx.salesOrder.findUniqueOrThrow.mockResolvedValueOnce(draft);
    await expect(
      service.updateDraftItems(
        'o-1',
        {
          updatedAt: now.toISOString(),
          items: [{ id: 'item-1', productId: 'p-other', quantity: 1 }],
        },
        'mgr-1',
        'MANAGER',
      ),
    ).rejects.toThrow('original product');

    tx.salesOrder.findUniqueOrThrow.mockResolvedValueOnce(draft);
    await expect(
      service.updateDraftItems(
        'o-1',
        {
          updatedAt: now.toISOString(),
          items: [{ productId: 'p-2', quantity: 1 }],
        },
        'mgr-1',
        'MANAGER',
      ),
    ).rejects.toThrow('Only owners can remove');

    // 7. updateDraftItems: owner replaces/adds/updates items
    tx.salesOrder.findUniqueOrThrow.mockResolvedValueOnce(draft);
    tx.product.findMany.mockResolvedValueOnce([
      { id: 'p-2', price: new Decimal('5.00'), cost: new Decimal('2.00') },
    ]);
    tx.salesOrder.update.mockResolvedValueOnce({
      ...draft,
      totalAmount: new Decimal('15.00'),
    });
    await expect(
      service.updateDraftItems(
        'o-1',
        {
          updatedAt: now.toISOString(),
          items: [
            { id: 'item-1', productId: 'p-1', quantity: 1 },
            { productId: 'p-2', quantity: 1 },
          ],
        },
        'owner-1',
        'OWNER',
      ),
    ).resolves.toMatchObject({ id: 'o-1' });

    // 8. create validation branches: missing/archived branch, mismatched customer, inactive product
    tx.branch.findUnique.mockResolvedValueOnce(null);
    await expect(
      service.create(
        {
          orderNumber: 'SO-BAD-1',
          storeId: 's-1',
          branchId: 'b-missing',
          items: [{ productId: 'p-1', quantity: 1 }],
        },
        'u-1',
      ),
    ).rejects.toThrow();

    tx.branch.findUnique.mockResolvedValueOnce({
      id: 'b-1',
      storeId: 's-1',
      archivedAt: new Date(),
    });
    await expect(
      service.create(
        {
          orderNumber: 'SO-BAD-2',
          storeId: 's-1',
          branchId: 'b-1',
          items: [{ productId: 'p-1', quantity: 1 }],
        },
        'u-1',
      ),
    ).rejects.toThrow();

    tx.branch.findUnique.mockResolvedValueOnce({
      id: 'b-1',
      storeId: 's-1',
      archivedAt: null,
    });
    tx.customer.findUnique.mockResolvedValueOnce({
      id: 'c-1',
      storeId: 's-other',
    });
    await expect(
      service.create(
        {
          orderNumber: 'SO-BAD-3',
          storeId: 's-1',
          branchId: 'b-1',
          customerId: 'c-1',
          items: [{ productId: 'p-1', quantity: 1 }],
        },
        'u-1',
      ),
    ).rejects.toThrow();

    tx.branch.findUnique.mockResolvedValueOnce({
      id: 'b-1',
      storeId: 's-1',
      archivedAt: null,
    });
    tx.product.findMany.mockResolvedValueOnce([
      {
        id: 'p-1',
        storeId: 's-1',
        isActive: false,
        archivedAt: null,
        price: 10,
      },
    ]);
    await expect(
      service.create(
        {
          orderNumber: 'SO-BAD-4',
          storeId: 's-1',
          branchId: 'b-1',
          items: [{ productId: 'p-1', quantity: 1 }],
        },
        'u-1',
      ),
    ).rejects.toThrow();
  });

  it('atomically redeems gift card on COMPLETED POS sale and credits back on cancellation', async () => {
    tx.branch.findUnique.mockResolvedValue(validBranch);
    tx.product.findMany.mockResolvedValue([validProduct]);
    tx.giftCard.findUnique.mockResolvedValue({
      id: 'gc-1',
      code: 'GC-100',
      isActive: true,
      expiresAt: null,
      balance: 50,
    });
    tx.giftCard.update.mockResolvedValue({ id: 'gc-1', balance: 19 });
    tx.giftCardTransaction.create.mockResolvedValue({ id: 'gct-1' });
    tx.giftCardTransaction.findMany.mockResolvedValue([
      { id: 'gct-1', giftCardId: 'gc-1', amount: -31 },
    ]);
    tx.salesOrder.create.mockResolvedValue({
      id: 'so-gc',
      orderNumber: 'SO-GC-1',
      status: SalesOrderStatus.COMPLETED,
      totalAmount: 31,
      refundedAmount: 0,
      branchId: 'branch-1',
      items: [{ productId: 'prod-1', quantity: 2, refundedQuantity: 0 }],
    });

    await service.create(
      {
        orderNumber: 'SO-GC-1',
        storeId: 'store-1',
        branchId: 'branch-1',
        paymentMethod: PaymentMethod.GIFT_CARD,
        giftCardCode: 'gc-100',
        items: [{ productId: 'prod-1', quantity: 2 }],
      },
      'user-1',
    );

    expect(tx.giftCard.update).toHaveBeenCalledTimes(1);
    const redeemCall = tx.giftCardTransaction.create.mock.calls[0] as [
      { data: { giftCardId: string; salesOrderId: string; type: string } },
    ];
    expect(redeemCall[0].data.giftCardId).toBe('gc-1');
    expect(redeemCall[0].data.salesOrderId).toBe('so-gc');
    expect(redeemCall[0].data.type).toBe('REDEEM');

    tx.salesOrder.findUniqueOrThrow.mockResolvedValue({
      id: 'so-gc',
      orderNumber: 'SO-GC-1',
      status: SalesOrderStatus.COMPLETED,
      totalAmount: 31,
      refundedAmount: 0,
      branchId: 'branch-1',
      items: [{ productId: 'prod-1', quantity: 2, refundedQuantity: 0 }],
    });
    tx.salesOrder.update.mockResolvedValue({
      id: 'so-gc',
      orderNumber: 'SO-GC-1',
      status: SalesOrderStatus.CANCELLED,
    });

    await service.update(
      'so-gc',
      { status: SalesOrderStatus.CANCELLED },
      'manager-1',
    );
    const refundCall = tx.giftCardTransaction.create.mock.calls[1] as [
      { data: { giftCardId: string; type: string } },
    ];
    expect(refundCall[0].data.giftCardId).toBe('gc-1');
    expect(refundCall[0].data.type).toBe('REFUND_CREDIT');
  });

  it('rejects gift card checkout when card is missing, expired, or has insufficient balance', async () => {
    tx.branch.findUnique.mockResolvedValue(validBranch);
    tx.product.findMany.mockResolvedValue([validProduct]);
    const expired = {
      id: 'gc-exp',
      code: 'EXPIRED',
      isActive: true,
      expiresAt: new Date('2020-01-01'),
      balance: 100,
    };
    const low = { ...expired, id: 'gc-low', expiresAt: null, balance: 5 };
    // Each card is read once to find it and again after it is locked.
    tx.giftCard.findUnique
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(expired)
      .mockResolvedValueOnce(expired)
      .mockResolvedValueOnce(low)
      .mockResolvedValueOnce(low);
    tx.salesOrder.create.mockResolvedValue({
      id: 'so-gc-err',
      orderNumber: 'SO-GC-ERR',
      status: SalesOrderStatus.COMPLETED,
      totalAmount: 31,
      branchId: 'branch-1',
      items: [{ productId: 'prod-1', quantity: 2 }],
    });

    for (const [code, message] of [
      ['MISSING', 'not found'],
      ['EXPIRED', 'expired'],
      ['LOW', 'Insufficient gift card balance'],
    ]) {
      await expect(
        service.create(
          {
            orderNumber: `SO-${code}`,
            storeId: 'store-1',
            branchId: 'branch-1',
            paymentMethod: PaymentMethod.GIFT_CARD,
            giftCardCode: code,
            items: [{ productId: 'prod-1', quantity: 2 }],
          },
          'user-1',
        ),
      ).rejects.toThrow(message);
    }
  });

  it('serves completed public receipts by signed token and hides drafts or invalid tokens', async () => {
    prisma.salesOrder.findUnique
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ status: SalesOrderStatus.DRAFT })
      .mockResolvedValueOnce({
        orderNumber: 'SO-PUB-1',
        status: SalesOrderStatus.COMPLETED,
        totalAmount: 25,
      });

    await expect(service.findPublicReceipt('short')).rejects.toThrow();
    await expect(
      service.findPublicReceipt('bad!token$chars@12345'),
    ).rejects.toThrow();
    await expect(
      service.findPublicReceipt('missing-token-123456'),
    ).rejects.toThrow();
    await expect(
      service.findPublicReceipt('draft-token-12345678'),
    ).rejects.toThrow();
    await expect(
      service.findPublicReceipt('valid-token-12345678'),
    ).resolves.toEqual(expect.objectContaining({ orderNumber: 'SO-PUB-1' }));
  });

  it('issues store-credit gift card atomically when refundToGiftCard is enabled', async () => {
    const refundOrder = {
      id: 'order-sc-1',
      orderNumber: 'SO-5001',
      status: SalesOrderStatus.COMPLETED,
      storeId: 'store-1',
      branchId: 'branch-1',
      customerId: 'cust-1',
      totalAmount: new Decimal('20.00'),
      refundedAmount: new Decimal('0.00'),
      items: [
        {
          id: 'item-1',
          productId: 'prod-1',
          quantity: 2,
          refundedQuantity: 0,
          unitPrice: new Decimal('10.00'),
          lineTotal: new Decimal('20.00'),
        },
      ],
    };
    tx.$queryRaw = jest.fn().mockResolvedValue([{ id: refundOrder.id }]);
    tx.salesOrder.findUniqueOrThrow.mockResolvedValueOnce(refundOrder);
    tx.salesRefund.findUnique.mockResolvedValueOnce(null);
    tx.salesRefund.createMany.mockResolvedValueOnce({ count: 1 });
    tx.salesRefundLine.createMany.mockResolvedValueOnce({ count: 1 });
    tx.giftCard.create.mockResolvedValueOnce({ id: 'gc-new' });
    tx.salesOrder.update.mockResolvedValueOnce({
      ...refundOrder,
      status: SalesOrderStatus.REFUNDED,
      refundedAmount: new Decimal('20.00'),
    });

    const res = await service.refund(
      refundOrder.id,
      {
        refundId: '11111111-1111-4111-8111-111111111111',
        items: [{ salesOrderItemId: 'item-1', quantity: 2 }],
        refundToGiftCard: true,
      },
      'user-1',
    );
    expect(tx.giftCard.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          storeId: 'store-1',
          code: 'SC-SO5001-111111',
          customerId: 'cust-1',
        }) as unknown,
      }),
    );
    expect(tx.salesRefund.createMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ toGiftCard: true }) as unknown,
      }),
    );
    expect(res).toEqual(
      expect.objectContaining({ issuedGiftCardCode: 'SC-SO5001-111111' }),
    );
  });
});
