jest.mock('../prisma/prisma.service', () => ({
  PrismaService: class PrismaService {},
}));

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { NotFoundException } from '@nestjs/common';
import { Role } from '../generated/prisma/enums';
import { GiftCardsController } from '../gift-cards/gift-cards.controller';
import { NotificationsController } from '../notifications/notifications.controller';
import { ProductImagesController } from '../products/product-images.controller';
import { ProductsController } from '../products/products.controller';
import { PurchaseOrdersController } from '../purchasing/purchasing.controller';
import { PublicReceiptsController } from '../sales-orders/public-receipts.controller';
import { StatisticsController } from '../statistics/statistics.controller';

describe('Phase 8 & 9 Controllers', () => {
  const owner = {
    userId: 'u-owner',
    email: 'owner@local',
    role: Role.OWNER,
    storeId: 's-1',
  };

  it('delegates PublicReceiptsController.findByToken to SalesOrdersService', () => {
    const salesOrders = {
      findPublicReceipt: jest.fn().mockReturnValue({ orderNumber: 'SO-1' }),
    };
    const controller = new PublicReceiptsController(salesOrders as never);
    expect(controller.findByToken('valid_token_1234')).toEqual({
      orderNumber: 'SO-1',
    });
    expect(salesOrders.findPublicReceipt).toHaveBeenCalledWith(
      'valid_token_1234',
    );
  });

  it('rejects path traversal and streams valid files in ProductImagesController', () => {
    const controller = new ProductImagesController();
    const res = { setHeader: jest.fn() };
    expect(() => controller.serveImage('../secret.png', res as never)).toThrow(
      NotFoundException,
    );
    expect(() => controller.serveImage('missing.png', res as never)).toThrow(
      NotFoundException,
    );

    const tempRoot = mkdtempSync(join(tmpdir(), 'storepilot-ctrl-img-'));
    const prev = process.env.PRODUCT_UPLOAD_DIR;
    process.env.PRODUCT_UPLOAD_DIR = tempRoot;
    try {
      const productsDir = join(tempRoot, 'products');
      mkdirSync(productsDir, { recursive: true });
      writeFileSync(
        join(productsDir, 'prod-1.png'),
        Buffer.from([137, 80, 78, 71]),
      );
      const stream = controller.serveImage('prod-1.png', res as never);
      expect(res.setHeader).toHaveBeenCalledWith('Content-Type', 'image/png');
      expect(stream).toBeDefined();
      const raw = stream.getStream();
      raw.on('error', () => undefined);
      raw.destroy();
    } finally {
      if (prev === undefined) delete process.env.PRODUCT_UPLOAD_DIR;
      else process.env.PRODUCT_UPLOAD_DIR = prev;
      rmSync(tempRoot, { recursive: true, force: true });
    }
  });

  it('delegates ProductsController bulkUpdatePrice and priceHistory with user context', () => {
    const productsService = {
      bulkUpdatePrice: jest.fn().mockReturnValue({ updatedCount: 3 }),
      priceHistory: jest.fn().mockReturnValue([]),
    };
    const controller = new ProductsController(productsService as never);
    expect(
      controller.bulkUpdatePrice(
        { storeId: 's-1', mode: 'PERCENTAGE', delta: 5, reason: 'Promo' },
        owner,
      ),
    ).toEqual({ updatedCount: 3 });
    expect(controller.priceHistory('p-1', owner)).toEqual([]);
    expect(productsService.priceHistory).toHaveBeenCalledWith('p-1', owner);
  });

  it('delegates NotificationsController digest config and logs', () => {
    const notifications = {
      getDigestConfig: jest.fn().mockReturnValue({ enabled: true }),
      updateDigestConfig: jest.fn().mockReturnValue({ enabled: true }),
      listDigestLogs: jest.fn().mockReturnValue([]),
    };
    const controller = new NotificationsController(notifications as never);
    expect(controller.getConfig('s-1', owner)).toEqual({ enabled: true });
    expect(
      controller.updateConfig(
        { storeId: 's-1', enabled: true, intervalHours: 12 },
        owner,
      ),
    ).toEqual({ enabled: true });
    expect(controller.listLogs('s-1', owner)).toEqual([]);
  });

  it('delegates GiftCardsController.topUp and StatisticsController date-scoped staffPerformance', () => {
    const giftCards = {
      topUp: jest.fn().mockReturnValue({ id: 'gc-1', balance: '75.00' }),
      setStatus: jest.fn().mockReturnValue({ id: 'gc-1', isActive: false }),
    };
    const gcController = new GiftCardsController(giftCards as never);
    expect(gcController.topUp('gc-1', { amount: 25 }, owner)).toEqual({
      id: 'gc-1',
      balance: '75.00',
    });
    expect(gcController.setStatus('gc-1', { isActive: false }, owner)).toEqual({
      id: 'gc-1',
      isActive: false,
    });

    const poService = {
      supplierScorecard: jest.fn().mockReturnValue([]),
    };
    const poController = new PurchaseOrdersController(poService as never);
    expect(poController.supplierScorecard('s-1', owner)).toEqual([]);
    expect(poService.supplierScorecard).toHaveBeenCalledWith('s-1');

    const stats = {
      staffPerformance: jest.fn().mockReturnValue({ leaderboard: [] }),
      inventoryValuation: jest.fn().mockReturnValue({ totalUnits: 0 }),
    };
    const statsController = new StatisticsController(stats as never);
    void statsController.staffPerformance(
      's-1',
      '3',
      '2026-07-01',
      '2026-07-31',
      owner,
    );
    expect(stats.staffPerformance).toHaveBeenCalledWith(
      's-1',
      3,
      '2026-07-01',
      '2026-07-31',
    );
    void statsController.inventoryValuation('s-1', '60', owner);
    expect(stats.inventoryValuation).toHaveBeenCalledWith('s-1', 60);
  });
});
