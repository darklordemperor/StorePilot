import { BadRequestException } from '@nestjs/common';
import { StockMovementType } from '../generated/prisma/enums';
import { InventoryDomainService } from '../inventory/inventory-domain.service';
import { PrismaService } from '../prisma/prisma.service';
import { StockMovementsService } from './stock-movements.service';

jest.mock('../prisma/prisma.service', () => ({
  PrismaService: class PrismaService {},
}));

describe('StockMovementsService', () => {
  const tx = {
    $queryRaw: jest.fn((_query: TemplateStringsArray, ids: string | string[]) =>
      Promise.resolve((Array.isArray(ids) ? ids : [ids]).map((id) => ({ id }))),
    ),
    inventoryStock: {
      upsert: jest.fn(),
      updateMany: jest.fn(),
    },
    stockMovement: {
      create: jest.fn(),
    },
  };

  const prisma = {
    $transaction: jest.fn((callback: (transaction: typeof tx) => unknown) =>
      callback(tx),
    ),
  } as unknown as jest.Mocked<PrismaService>;

  let service: StockMovementsService;
  let inventoryDomainService: InventoryDomainService;

  beforeEach(() => {
    jest.clearAllMocks();
    inventoryDomainService = new InventoryDomainService();
    service = new StockMovementsService(prisma, inventoryDomainService);
  });

  it('increments inventory for incoming stock via inventory domain service', async () => {
    tx.stockMovement.create.mockResolvedValue({ id: 'movement-1' });

    await service.create(
      {
        type: StockMovementType.IN,
        quantity: 5,
        productId: 'product-1',
        branchId: 'branch-1',
      },
      'user-1',
    );

    expect(tx.inventoryStock.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        update: { quantity: { increment: 5 } },
        create: expect.objectContaining({ quantity: 5 }) as unknown,
      }),
    );
  });

  it('blocks movements that would create negative stock', async () => {
    tx.inventoryStock.updateMany.mockResolvedValue({ count: 0 });

    await expect(
      service.create(
        {
          type: StockMovementType.OUT,
          quantity: 5,
          productId: 'product-1',
          branchId: 'branch-1',
        },
        'user-1',
      ),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(tx.stockMovement.create).not.toHaveBeenCalled();
  });

  it('rejects updates because stock movements are immutable', () => {
    expect(() => service.update('movement-1', { note: 'Changed' })).toThrow(
      BadRequestException,
    );
  });

  it('rejects deletion because stock movements are immutable', () => {
    expect(() => service.remove('movement-1')).toThrow(BadRequestException);
  });

  it('lists stock movements with filters and finds a single movement', async () => {
    const movement = { id: 'm-1', quantity: 5 };
    const mockPrisma = prisma as unknown as {
      stockMovement: { findMany: jest.Mock; findUniqueOrThrow: jest.Mock };
    };
    mockPrisma.stockMovement = {
      findMany: jest.fn().mockResolvedValue([movement]),
      findUniqueOrThrow: jest.fn().mockResolvedValue(movement),
    };

    await expect(
      service.findAll({
        branchId: 'b-1',
        storeId: 's-1',
        search: 'Latte',
        page: 1,
        limit: 10,
      }),
    ).resolves.toEqual([movement]);
    await expect(service.findOne('m-1')).resolves.toBe(movement);
  });
});
