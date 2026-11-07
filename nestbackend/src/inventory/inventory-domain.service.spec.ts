import { BadRequestException } from '@nestjs/common';
import { StockMovementType } from '../generated/prisma/enums';
import {
  InventoryDomainService,
  TransactionClient,
} from './inventory-domain.service';

describe('InventoryDomainService', () => {
  let service: InventoryDomainService;

  beforeEach(() => {
    service = new InventoryDomainService();
  });

  describe('computeNextQuantity', () => {
    it('handles IN movement type by adding quantity', () => {
      expect(service.computeNextQuantity(10, 5, StockMovementType.IN)).toBe(15);
    });

    it('handles RETURN movement type by adding quantity', () => {
      expect(service.computeNextQuantity(10, 2, StockMovementType.RETURN)).toBe(
        12,
      );
    });

    it('handles OUT movement type by subtracting quantity', () => {
      expect(service.computeNextQuantity(10, 4, StockMovementType.OUT)).toBe(6);
    });

    it('handles SALE movement type by subtracting quantity', () => {
      expect(service.computeNextQuantity(10, 10, StockMovementType.SALE)).toBe(
        0,
      );
    });

    it('handles ADJUSTMENT movement type by setting target quantity', () => {
      expect(
        service.computeNextQuantity(10, 42, StockMovementType.ADJUSTMENT),
      ).toBe(42);
    });

    it('throws BadRequestException if OUT would cause negative stock', () => {
      expect(() =>
        service.computeNextQuantity(5, 6, StockMovementType.OUT),
      ).toThrow(BadRequestException);
    });

    it('throws BadRequestException if SALE would cause negative stock', () => {
      expect(() =>
        service.computeNextQuantity(0, 1, StockMovementType.SALE),
      ).toThrow(BadRequestException);
    });

    it('throws BadRequestException if movement quantity is negative', () => {
      expect(() =>
        service.computeNextQuantity(10, -5, StockMovementType.IN),
      ).toThrow('Movement quantity cannot be negative');
    });
  });

  describe('recordMovement', () => {
    const tx = {
      inventoryStock: {
        findUnique: jest.fn(),
        upsert: jest.fn(),
      },
      stockMovement: {
        create: jest.fn(),
      },
    };

    beforeEach(() => {
      jest.clearAllMocks();
    });

    it('records movement and updates inventory atomically', async () => {
      tx.inventoryStock.findUnique.mockResolvedValue({ quantity: 20 });
      tx.stockMovement.create.mockResolvedValue({ id: 'mov-123' });

      const result = await service.recordMovement(
        tx as unknown as TransactionClient,
        {
          type: StockMovementType.SALE,
          quantity: 5,
          productId: 'prod-1',
          branchId: 'branch-1',
          userId: 'user-1',
          salesOrderId: 'so-1',
          note: 'Test sale',
        },
      );

      expect(tx.inventoryStock.upsert).toHaveBeenCalledWith({
        where: {
          productId_branchId: {
            productId: 'prod-1',
            branchId: 'branch-1',
          },
        },
        update: { quantity: 15 },
        create: {
          productId: 'prod-1',
          branchId: 'branch-1',
          quantity: 15,
        },
      });
      expect(tx.stockMovement.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            type: StockMovementType.SALE,
            quantity: 5,
            productId: 'prod-1',
            branchId: 'branch-1',
          }) as unknown,
        }),
      );
      expect(result).toEqual({ id: 'mov-123' });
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
