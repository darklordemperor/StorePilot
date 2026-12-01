import { InventoryDomainService } from '../inventory/inventory-domain.service';
import { PrismaService } from '../prisma/prisma.service';
import { StockTransfersService } from './stock-transfers.service';

jest.mock('../prisma/prisma.service', () => ({
  PrismaService: class PrismaService {},
}));

describe('StockTransfersService', () => {
  const tx = {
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
});
