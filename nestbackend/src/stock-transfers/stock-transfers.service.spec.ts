import type { EventsService } from '../events/events.service';
import { InventoryDomainService } from '../inventory/inventory-domain.service';
import { PrismaService } from '../prisma/prisma.service';
import { StockTransfersService } from './stock-transfers.service';

jest.mock('../prisma/prisma.service', () => ({
  PrismaService: class PrismaService {},
}));

describe('StockTransfersService', () => {
  const tx = {
    inventoryStock: { findMany: jest.fn() },
    stockTransfer: { updateMany: jest.fn(), findUniqueOrThrow: jest.fn() },
    $queryRaw: jest.fn(),
  };
  const inventory = { transferStock: jest.fn() };
  const prisma = {
    $transaction: (run: (client: typeof tx) => unknown) => run(tx),
  };
  const service = new StockTransfersService(
    prisma as unknown as PrismaService,
    inventory as unknown as InventoryDomainService,
  );

  beforeEach(() => {
    jest.resetAllMocks();
  });

  it('publishes approval once after commit even when the callback is replayed', async () => {
    tx.inventoryStock.findMany.mockResolvedValue([
      { productId: 'coffee', quantity: 1 },
    ]);
    const emit = jest.fn();
    const approval = new StockTransfersService(
      {
        $transaction: async (run: (client: typeof tx) => Promise<unknown>) => {
          await run(tx);
          expect(emit).not.toHaveBeenCalled();
          const result = await run(tx);
          expect(emit).not.toHaveBeenCalled();
          return result;
        },
      } as unknown as PrismaService,
      inventory as unknown as InventoryDomainService,
      { emit } as unknown as EventsService,
    );
    tx.stockTransfer.updateMany.mockResolvedValue({ count: 1 });
    tx.stockTransfer.findUniqueOrThrow.mockResolvedValue({
      id: 'transfer',
      status: 'APPROVED',
      sourceBranch: { storeId: 'shop' },
      sourceBranchId: 'a',
      destinationBranchId: 'b',
      items: [{ productId: 'coffee', quantity: 1 }],
    });
    tx.$queryRaw
      .mockResolvedValueOnce([{ storeId: 'shop' }, { storeId: 'shop' }])
      .mockResolvedValueOnce([{ id: 'coffee' }])
      .mockResolvedValueOnce([{ storeId: 'shop' }, { storeId: 'shop' }])
      .mockResolvedValueOnce([{ id: 'coffee' }]);
    await approval.approve('transfer', 'actor');
    expect(emit).toHaveBeenCalledTimes(1);
    expect(emit).toHaveBeenCalledWith('shop', 'TRANSFER_APPROVED', {
      transferId: 'transfer',
    });
  });

  it('rejects transfers that start and end at the same branch', async () => {
    await expect(
      service.create(
        {
          sourceBranchId: 'same',
          destinationBranchId: 'same',
          productId: 'product',
          quantity: 1,
        },
        'staff',
      ),
    ).rejects.toThrow('Choose two different branches');
    expect(tx.$queryRaw).not.toHaveBeenCalled();
  });

  it('returns a completed receipt without writing stock again on retry', async () => {
    const transfer = {
      id: 'example',
      status: 'RECEIVED',
      receivedById: 'first-receiver',
      items: [
        {
          productId: 'coffee',
          quantity: 2,
          product: { id: 'coffee', name: 'Coffee', sku: 'C1' },
        },
      ],
    };
    tx.stockTransfer.updateMany.mockResolvedValue({ count: 0 });
    tx.stockTransfer.findUniqueOrThrow.mockResolvedValue(transfer);

    await expect(
      service.receive('example', 'second-receiver'),
    ).resolves.toMatchObject(transfer);
    expect(inventory.transferStock).not.toHaveBeenCalled();
  });

  it('lists, creates, approves, receives, and cancels transfers', async () => {
    const transfer = {
      id: 'tr-1',
      status: 'REQUESTED',
      sourceBranchId: 'b-1',
      destinationBranchId: 'b-2',
      items: [
        {
          productId: 'p-1',
          quantity: 3,
          product: { id: 'p-1', name: 'Coffee', sku: 'C-1' },
        },
      ],
    };
    const mockTx = tx as unknown as {
      stockTransfer: {
        findMany: jest.Mock;
        create: jest.Mock;
        updateMany: jest.Mock;
        findUniqueOrThrow: jest.Mock;
      };
      inventoryStock: { findMany: jest.Mock };
      $queryRaw: jest.Mock;
    };
    mockTx.stockTransfer.findMany = jest.fn().mockResolvedValue([transfer]);
    mockTx.stockTransfer.create = jest.fn().mockResolvedValue(transfer);
    mockTx.inventoryStock = {
      findMany: jest
        .fn()
        .mockResolvedValue([{ productId: 'p-1', quantity: 10 }]),
    };
    (
      prisma as unknown as { stockTransfer: typeof mockTx.stockTransfer }
    ).stockTransfer = mockTx.stockTransfer;

    const list = await service.findAll({
      storeId: 's-1',
      branchId: 'b-1',
      page: 1,
      limit: 10,
    });
    expect(list[0].quantity).toBe(3);

    mockTx.$queryRaw
      .mockResolvedValueOnce([
        { id: 'b-1', storeId: 's-1' },
        { id: 'b-2', storeId: 's-1' },
      ])
      .mockResolvedValueOnce([{ id: 'p-1' }]);
    const created = await service.create(
      {
        sourceBranchId: 'b-1',
        destinationBranchId: 'b-2',
        items: [{ productId: 'p-1', quantity: 3 }],
      },
      'staff-1',
    );
    expect(created.id).toBe('tr-1');

    mockTx.$queryRaw
      .mockResolvedValueOnce([
        { id: 'b-1', storeId: 's-1' },
        { id: 'b-2', storeId: 's-1' },
      ])
      .mockResolvedValueOnce([{ id: 'p-1' }]);
    mockTx.stockTransfer.findUniqueOrThrow.mockResolvedValue(transfer);
    mockTx.stockTransfer.updateMany.mockResolvedValue({ count: 1 });
    await expect(service.approve('tr-1', 'mgr-1')).resolves.toMatchObject({
      id: 'tr-1',
    });

    mockTx.$queryRaw
      .mockResolvedValueOnce([
        { id: 'b-1', storeId: 's-1' },
        { id: 'b-2', storeId: 's-1' },
      ])
      .mockResolvedValueOnce([{ id: 'p-1' }]);
    mockTx.stockTransfer.findUniqueOrThrow.mockResolvedValue({
      ...transfer,
      status: 'APPROVED',
    });
    await expect(service.receive('tr-1', 'staff-2')).resolves.toMatchObject({
      id: 'tr-1',
    });
    expect(inventory.transferStock).toHaveBeenCalled();

    mockTx.stockTransfer.findUniqueOrThrow.mockResolvedValue({
      ...transfer,
      status: 'CANCELLED',
    });
    await expect(service.cancel('tr-1', 'mgr-1')).resolves.toMatchObject({
      id: 'tr-1',
    });
  });

  it('covers validation errors, insufficient stock, and conflicting status transitions', async () => {
    const mockTx = tx as unknown as {
      stockTransfer: {
        findMany: jest.Mock;
        updateMany: jest.Mock;
        findUniqueOrThrow: jest.Mock;
      };
      inventoryStock: { findMany: jest.Mock };
      $queryRaw: jest.Mock;
    };
    mockTx.stockTransfer.findMany = jest.fn().mockResolvedValue([]);
    (
      prisma as unknown as { stockTransfer: typeof mockTx.stockTransfer }
    ).stockTransfer = mockTx.stockTransfer;
    await service.findAll({ offset: 0 });

    // Cross-store branches
    mockTx.$queryRaw.mockResolvedValueOnce([
      { id: 'b-1', storeId: 's-1' },
      { id: 'b-2', storeId: 's-2' },
    ]);
    await expect(
      service.create(
        {
          sourceBranchId: 'b-1',
          destinationBranchId: 'b-2',
          productId: 'p-1',
          quantity: 1,
        },
        'u-1',
      ),
    ).rejects.toThrow();

    // Missing/archived product
    mockTx.$queryRaw
      .mockResolvedValueOnce([
        { id: 'b-1', storeId: 's-1' },
        { id: 'b-2', storeId: 's-1' },
      ])
      .mockResolvedValueOnce([]);
    await expect(
      service.create(
        {
          sourceBranchId: 'b-1',
          destinationBranchId: 'b-2',
          items: [{ productId: 'p-archived', quantity: 1 }],
        },
        'u-1',
      ),
    ).rejects.toThrow();

    // Insufficient source stock
    mockTx.$queryRaw
      .mockResolvedValueOnce([
        { id: 'b-1', storeId: 's-1' },
        { id: 'b-2', storeId: 's-1' },
      ])
      .mockResolvedValueOnce([{ id: 'p-1' }]);
    mockTx.inventoryStock = {
      findMany: jest
        .fn()
        .mockResolvedValue([{ productId: 'p-1', quantity: 1 }]),
    };
    await expect(
      service.create(
        {
          sourceBranchId: 'b-1',
          destinationBranchId: 'b-2',
          items: [{ productId: 'p-1', quantity: 5 }],
        },
        'u-1',
      ),
    ).rejects.toThrow();

    // Conflicting transition
    mockTx.stockTransfer.updateMany.mockResolvedValueOnce({ count: 0 });
    mockTx.stockTransfer.findUniqueOrThrow.mockResolvedValueOnce({
      id: 'tr-1',
      status: 'CANCELLED',
      items: [],
    });
    await expect(service.approve('tr-1', 'mgr-1')).rejects.toThrow(
      'Only a requested transfer can be approved',
    );

    // Idempotent approve when already RECEIVED, and receive/cancel conflicts
    mockTx.stockTransfer.updateMany.mockResolvedValueOnce({ count: 0 });
    mockTx.stockTransfer.findUniqueOrThrow.mockResolvedValueOnce({
      id: 'tr-1',
      status: 'RECEIVED',
      items: [],
    });
    await expect(service.approve('tr-1', 'mgr-1')).resolves.toMatchObject({
      status: 'RECEIVED',
    });

    mockTx.stockTransfer.updateMany.mockResolvedValueOnce({ count: 0 });
    mockTx.stockTransfer.findUniqueOrThrow.mockResolvedValueOnce({
      id: 'tr-1',
      status: 'CANCELLED',
      items: [],
    });
    await expect(service.receive('tr-1', 'u-1')).rejects.toThrow(
      'Only an approved transfer can be received',
    );

    mockTx.stockTransfer.updateMany.mockResolvedValueOnce({ count: 0 });
    mockTx.stockTransfer.findUniqueOrThrow.mockResolvedValueOnce({
      id: 'tr-1',
      status: 'RECEIVED',
      items: [],
    });
    await expect(service.cancel('tr-1', 'mgr-1')).rejects.toThrow(
      'Only a requested or approved transfer can be cancelled',
    );
  });
});
