jest.mock('../prisma/prisma.service', () => ({
  PrismaService: class PrismaService {},
}));

import { LowStockService } from './low-stock.service';

describe('LowStockService', () => {
  const jobQueue = { register: jest.fn(), enqueue: jest.fn() };
  const webhooks = { dispatch: jest.fn() };
  const events = { emit: jest.fn() };
  const tx = {
    inventoryStock: { findMany: jest.fn() },
    inventoryReorderRule: { findMany: jest.fn() },
  };
  const service = new LowStockService(
    jobQueue as never,
    webhooks as never,
    events as never,
  );
  const balance = (productId: string, quantity: number) => ({
    productId,
    quantity,
    product: { name: productId, sku: `SKU-${productId}`, storeId: 's-1' },
  });

  beforeEach(() => jest.clearAllMocks());

  it('announces only a product that crosses its own minimum', async () => {
    tx.inventoryStock.findMany.mockResolvedValue([
      balance('crossed', 5),
      balance('already-low', 2),
      balance('enough', 6),
    ]);
    tx.inventoryReorderRule.findMany.mockResolvedValue(
      ['crossed', 'already-low', 'enough'].map((productId) => ({
        productId,
        minimum: 5,
      })),
    );

    await service.check(tx as never, 'b-1', [
      ['crossed', 1],
      ['already-low', 3],
      ['enough', 10],
    ]);

    expect(jobQueue.enqueue).toHaveBeenCalledTimes(1);
    expect(jobQueue.enqueue).toHaveBeenCalledWith(
      'stock.low',
      {
        storeId: 's-1',
        branchId: 'b-1',
        productId: 'crossed',
        product: 'crossed',
        sku: 'SKU-crossed',
        quantity: 5,
        minimum: 5,
      },
      { name: 'low-stock:SKU-crossed' },
      tx,
    );
  });

  it('queues the default minimum crossing without notifying before commit', async () => {
    tx.inventoryStock.findMany.mockResolvedValueOnce([balance('tea', 10)]);
    tx.inventoryReorderRule.findMany.mockResolvedValueOnce([]);
    await service.check(tx as never, 'b-1', [['tea', 1]]);
    expect(jobQueue.enqueue).toHaveBeenCalledWith(
      'stock.low',
      expect.objectContaining({ minimum: 10, quantity: 10 }),
      { name: 'low-stock:SKU-tea' },
      tx,
    );
    expect(webhooks.dispatch).not.toHaveBeenCalled();
    expect(events.emit).not.toHaveBeenCalled();
  });

  it('reads nothing when no stock was removed', async () => {
    await service.check(tx as never, 'b-1', [['p-1', -4]]);
    expect(tx.inventoryStock.findMany).not.toHaveBeenCalled();
  });

  it('sends the job to webhooks and to open dashboards', async () => {
    service.onModuleInit();
    const [type, run] = (
      jobQueue.register.mock.calls as Array<
        [string, (job: object) => Promise<void>]
      >
    )[0];
    expect(type).toBe('stock.low');
    await run({ storeId: 's-1', sku: 'SKU-1' });
    const sent = ['s-1', 'LOW_STOCK', { sku: 'SKU-1' }];
    expect(webhooks.dispatch).toHaveBeenCalledWith(...sent);
    expect(events.emit).toHaveBeenCalledWith(...sent);
  });
});
