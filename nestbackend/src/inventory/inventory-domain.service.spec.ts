import { BadRequestException } from '@nestjs/common';
import { StockMovementType } from '../generated/prisma/enums';
import {
  InventoryDomainService,
  TransactionClient,
} from './inventory-domain.service';

describe('InventoryDomainService', () => {
  let service: InventoryDomainService;
  const lockTargets = jest.fn(
    (_query: TemplateStringsArray, ids: string | string[]) =>
      Promise.resolve((Array.isArray(ids) ? ids : [ids]).map((id) => ({ id }))),
  );

  beforeEach(() => {
    service = new InventoryDomainService();
  });

  describe('recordMovement', () => {
    const tx = {
      $queryRaw: lockTargets,
      inventoryStock: {
        upsert: jest.fn(),
        updateMany: jest.fn(),
      },
      stockMovement: {
        create: jest.fn(),
      },
    };
    const stockKey = { productId: 'prod-1', branchId: 'branch-1' };

    beforeEach(() => {
      jest.clearAllMocks();
    });

    it.each([StockMovementType.OUT, StockMovementType.SALE])(
      'records %s after a guarded decrement',
      async (type) => {
        tx.inventoryStock.updateMany.mockResolvedValue({ count: 1 });
        tx.stockMovement.create.mockResolvedValue({ id: 'mov-123' });

        const result = await service.recordMovement(
          tx as unknown as TransactionClient,
          {
            type,
            quantity: 5,
            productId: 'prod-1',
            branchId: 'branch-1',
            userId: 'user-1',
            salesOrderId: 'so-1',
            note: 'Test sale',
          },
        );

        expect(tx.inventoryStock.updateMany).toHaveBeenCalledWith({
          where: { ...stockKey, quantity: { gte: 5 } },
          data: { quantity: { decrement: 5 } },
        });
        expect(tx.stockMovement.create).toHaveBeenCalledWith(
          expect.objectContaining({
            data: expect.objectContaining({
              type,
              quantity: 5,
              productId: 'prod-1',
              branchId: 'branch-1',
            }) as unknown,
          }),
        );
        expect(result).toEqual({ id: 'mov-123' });
      },
    );

    it.each([StockMovementType.IN, StockMovementType.RETURN])(
      'increments the current stock for %s',
      async (type) => {
        await service.recordMovement(tx as unknown as TransactionClient, {
          ...stockKey,
          type,
          quantity: 5,
        });

        expect(tx.inventoryStock.upsert).toHaveBeenCalledWith({
          where: { productId_branchId: stockKey },
          update: { quantity: { increment: 5 } },
          create: { ...stockKey, quantity: 5 },
        });
      },
    );

    it.each([0, 42])(
      'sets the stock to exactly %i for adjustments',
      async (quantity) => {
        await service.recordMovement(tx as unknown as TransactionClient, {
          ...stockKey,
          type: StockMovementType.ADJUSTMENT,
          quantity,
        });

        expect(tx.inventoryStock.upsert).toHaveBeenCalledWith({
          where: { productId_branchId: stockKey },
          update: { quantity },
          create: { ...stockKey, quantity },
        });
      },
    );

    it.each([StockMovementType.OUT, StockMovementType.SALE])(
      'rejects %s when stock is insufficient',
      async (type) => {
        tx.inventoryStock.updateMany.mockResolvedValue({ count: 0 });

        await expect(
          service.recordMovement(tx as unknown as TransactionClient, {
            ...stockKey,
            type,
            quantity: 5,
          }),
        ).rejects.toBeInstanceOf(BadRequestException);
        expect(tx.stockMovement.create).not.toHaveBeenCalled();
      },
    );

    it('rejects negative adjustments', async () => {
      await expect(
        service.recordMovement(tx as unknown as TransactionClient, {
          ...stockKey,
          type: StockMovementType.ADJUSTMENT,
          quantity: -1,
        }),
      ).rejects.toThrow('Movement quantity cannot be negative');
      expect(tx.inventoryStock.upsert).not.toHaveBeenCalled();
    });

    it('rejects movements for archived products before writing inventory', async () => {
      lockTargets
        .mockResolvedValueOnce([{ id: stockKey.branchId }])
        .mockResolvedValueOnce([]);

      await expect(
        service.recordMovement(tx as unknown as TransactionClient, {
          ...stockKey,
          type: StockMovementType.IN,
          quantity: 5,
        }),
      ).rejects.toThrow('Stock requires existing, non-archived products');
      expect(tx.inventoryStock.upsert).not.toHaveBeenCalled();
      expect(tx.stockMovement.create).not.toHaveBeenCalled();
    });

    it('rejects non-positive quantity for standard movements', async () => {
      await expect(
        service.recordMovement(tx as unknown as TransactionClient, {
          type: StockMovementType.IN,
          quantity: 0,
          productId: 'prod-1',
          branchId: 'branch-1',
        }),
      ).rejects.toThrow('Movement quantity must be greater than zero');
    });
  });

  describe('deductStockBatch', () => {
    const tx = {
      $queryRaw: lockTargets,
      inventoryStock: {
        updateMany: jest.fn(),
      },
      stockMovement: {
        createMany: jest.fn(),
      },
    };

    beforeEach(() => {
      jest.clearAllMocks();
    });

    it('deducts stock atomically and creates stock movement audit records in batch', async () => {
      tx.inventoryStock.updateMany.mockResolvedValue({ count: 1 });
      tx.stockMovement.createMany.mockResolvedValue({ count: 2 });

      await service.deductStockBatch(
        tx as unknown as TransactionClient,
        [
          { productId: 'prod-1', quantity: 2 },
          { productId: 'prod-1', quantity: 3 },
          { productId: 'prod-2', quantity: 1 },
        ],
        'branch-1',
        'so-1',
        'user-1',
        'Order deduction',
      );

      // prod-1 aggregated to 5, prod-2 is 1
      expect(tx.inventoryStock.updateMany).toHaveBeenCalledWith({
        where: {
          productId: 'prod-1',
          branchId: 'branch-1',
          quantity: { gte: 5 },
        },
        data: {
          quantity: { decrement: 5 },
        },
      });
      expect(tx.inventoryStock.updateMany).toHaveBeenCalledWith({
        where: {
          productId: 'prod-2',
          branchId: 'branch-1',
          quantity: { gte: 1 },
        },
        data: {
          quantity: { decrement: 1 },
        },
      });
      expect(tx.stockMovement.createMany).toHaveBeenCalledWith({
        data: [
          {
            type: StockMovementType.SALE,
            quantity: 2,
            productId: 'prod-1',
            branchId: 'branch-1',
            salesOrderId: 'so-1',
            userId: 'user-1',
            note: 'Order deduction',
          },
          {
            type: StockMovementType.SALE,
            quantity: 3,
            productId: 'prod-1',
            branchId: 'branch-1',
            salesOrderId: 'so-1',
            userId: 'user-1',
            note: 'Order deduction',
          },
          {
            type: StockMovementType.SALE,
            quantity: 1,
            productId: 'prod-2',
            branchId: 'branch-1',
            salesOrderId: 'so-1',
            userId: 'user-1',
            note: 'Order deduction',
          },
        ],
      });
    });

    it('throws BadRequestException if atomic update matches 0 records (insufficient stock / race condition)', async () => {
      tx.inventoryStock.updateMany.mockResolvedValue({ count: 0 });

      await expect(
        service.deductStockBatch(
          tx as unknown as TransactionClient,
          [{ productId: 'prod-1', quantity: 5 }],
          'branch-1',
          'so-1',
        ),
      ).rejects.toThrow(
        'Insufficient stock to complete operation. Stock may have been modified concurrently.',
      );

      expect(tx.stockMovement.createMany).not.toHaveBeenCalled();
    });

    it('throws BadRequestException if item quantity is non-positive', async () => {
      await expect(
        service.deductStockBatch(
          tx as unknown as TransactionClient,
          [{ productId: 'prod-1', quantity: 0 }],
          'branch-1',
          'so-1',
        ),
      ).rejects.toThrow('Movement quantity must be greater than zero');
    });

    it('does nothing when items array is empty', async () => {
      await service.deductStockBatch(
        tx as unknown as TransactionClient,
        [],
        'branch-1',
        'so-1',
      );

      expect(tx.inventoryStock.updateMany).not.toHaveBeenCalled();
      expect(tx.stockMovement.createMany).not.toHaveBeenCalled();
    });
  });

  describe('restoreStockBatch', () => {
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ id: 'branch-1' }]),
      inventoryStock: {
        upsert: jest.fn(),
      },
      stockMovement: {
        createMany: jest.fn(),
      },
    };

    beforeEach(() => {
      jest.clearAllMocks();
    });

    it('restores stock via upsert increment and creates RETURN stock movements in batch', async () => {
      tx.inventoryStock.upsert.mockResolvedValue({});
      tx.stockMovement.createMany.mockResolvedValue({ count: 2 });

      await service.restoreStockBatch(
        tx as unknown as TransactionClient,
        [
          { productId: 'prod-1', quantity: 2 },
          { productId: 'prod-1', quantity: 1 },
        ],
        'branch-1',
        'so-1',
        'user-1',
        'Order return',
      );

      expect(tx.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
        tx.inventoryStock.upsert.mock.invocationCallOrder[0],
      );
      expect(tx.inventoryStock.upsert).toHaveBeenCalledWith({
        where: {
          productId_branchId: { productId: 'prod-1', branchId: 'branch-1' },
        },
        update: {
          quantity: { increment: 3 },
        },
        create: {
          productId: 'prod-1',
          branchId: 'branch-1',
          quantity: 3,
        },
      });
      expect(tx.stockMovement.createMany).toHaveBeenCalledWith({
        data: [
          {
            type: StockMovementType.RETURN,
            quantity: 2,
            productId: 'prod-1',
            branchId: 'branch-1',
            salesOrderId: 'so-1',
            userId: 'user-1',
            note: 'Order return',
          },
          {
            type: StockMovementType.RETURN,
            quantity: 1,
            productId: 'prod-1',
            branchId: 'branch-1',
            salesOrderId: 'so-1',
            userId: 'user-1',
            note: 'Order return',
          },
        ],
      });
    });

    it('throws BadRequestException if item quantity is non-positive', async () => {
      await expect(
        service.restoreStockBatch(
          tx as unknown as TransactionClient,
          [{ productId: 'prod-1', quantity: -1 }],
          'branch-1',
          'so-1',
        ),
      ).rejects.toThrow('Movement quantity must be greater than zero');
      expect(tx.$queryRaw).not.toHaveBeenCalled();
    });

    it('does nothing when items array is empty', async () => {
      await service.restoreStockBatch(
        tx as unknown as TransactionClient,
        [],
        'branch-1',
        'so-1',
      );

      expect(tx.inventoryStock.upsert).not.toHaveBeenCalled();
      expect(tx.stockMovement.createMany).not.toHaveBeenCalled();
    });
  });
});
