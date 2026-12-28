import { ForbiddenException } from '@nestjs/common';
import { ActivityController } from '../activity/activity.controller';
import type { ActivityService } from '../activity/activity.service';
import { BranchesController } from '../branches/branches.controller';
import type { BranchesService } from '../branches/branches.service';
import { CashShiftsController } from '../cash-shifts/cash-shifts.controller';
import type { CashShiftsService } from '../cash-shifts/cash-shifts.service';
import { CategoriesController } from '../categories/categories.controller';
import type { CategoriesService } from '../categories/categories.service';
import { CustomersController } from '../customers/customers.controller';
import type { CustomersService } from '../customers/customers.service';
import { Role } from '../generated/prisma/enums';
import { HealthController } from '../health/health.controller';
import { InventoryController } from '../inventory/inventory.controller';
import type { InventoryService } from '../inventory/inventory.service';
import type { PrismaService } from '../prisma/prisma.service';
import { ProductsController } from '../products/products.controller';
import type { ProductsService } from '../products/products.service';
import { PromoCodesController } from '../promo-codes/promo-codes.controller';
import type { PromoCodesService } from '../promo-codes/promo-codes.service';
import {
  PurchaseOrdersController,
  SuppliersController,
} from '../purchasing/purchasing.controller';
import type { PurchaseOrdersService } from '../purchasing/purchase-orders.service';
import type { SuppliersService } from '../purchasing/suppliers.service';
import { SalesOrderItemsController } from '../sales-order-items/sales-order-items.controller';
import type { SalesOrderItemsService } from '../sales-order-items/sales-order-items.service';
import { SalesOrdersController } from '../sales-orders/sales-orders.controller';
import type { SalesOrdersService } from '../sales-orders/sales-orders.service';
import { StatisticsController } from '../statistics/statistics.controller';
import type { StatisticsService } from '../statistics/statistics.service';
import { StockCountsController } from '../stock-counts/stock-counts.controller';
import type { StockCountsService } from '../stock-counts/stock-counts.service';
import { StockMovementsController } from '../stock-movements/stock-movements.controller';
import type { StockMovementsService } from '../stock-movements/stock-movements.service';
import { StockTransfersController } from '../stock-transfers/stock-transfers.controller';
import type { StockTransfersService } from '../stock-transfers/stock-transfers.service';
import { StoresController } from '../stores/stores.controller';
import type { StoresService } from '../stores/stores.service';
import { UsersController } from '../users/users.controller';
import type { UsersService } from '../users/users.service';

jest.mock('../prisma/prisma.service', () => ({
  PrismaService: class PrismaService {},
}));
jest.mock('../customers/customer-directory', () => ({
  getCustomerDirectory: jest.fn(),
  getCustomerPurchaseHistory: jest.fn(),
}));

const manager = {
  userId: 'mgr-1',
  email: 'manager@storepilot.local',
  role: Role.MANAGER,
  storeId: 'store-1',
  branchId: 'branch-1',
};

const owner = {
  userId: 'own-1',
  email: 'owner@storepilot.local',
  role: Role.OWNER,
  storeId: null,
  branchId: null,
};

function stubService(methods: string[]) {
  return Object.fromEntries(
    methods.map((m) => [m, jest.fn().mockResolvedValue('ok')]),
  );
}

describe('Resource controllers delegation and tenant scoping', () => {
  it('checks health endpoint against Prisma', async () => {
    const prisma = { $queryRaw: jest.fn().mockResolvedValue([1]) };
    const health = new HealthController(prisma as unknown as PrismaService);
    const result = await health.check();
    expect(result.status).toBe('ok');
    expect(result.database).toBe('ok');
  });

  it('delegates Stores, Branches, Categories, Products, and Users controllers with tenant guards', async () => {
    const storesSvc = stubService([
      'create',
      'findAll',
      'findOne',
      'update',
      'remove',
    ]);
    const stores = new StoresController(storesSvc as unknown as StoresService);
    await stores.create({ name: 'S1' });
    await stores.findAll(manager);
    expect(storesSvc.findAll).toHaveBeenCalledWith('store-1');
    await stores.findOne('store-1', manager);
    await stores.update('store-1', { name: 'S2' }, manager);
    await stores.remove('store-1', owner);
    expect(() => stores.findOne('store-2', manager)).toThrow(
      ForbiddenException,
    );

    const branchesSvc = stubService([
      'create',
      'findAll',
      'findOne',
      'update',
      'remove',
    ]);
    const branches = new BranchesController(
      branchesSvc as unknown as BranchesService,
    );
    await branches.create({ name: 'B1', storeId: 'store-1' }, manager);
    await branches.findAll(manager);
    await branches.findOne('b-1');
    await branches.update('b-1', { name: 'B2' }, manager);
    await branches.remove('b-1', owner);
    expect(() =>
      branches.create({ name: 'B1', storeId: 'store-2' }, manager),
    ).toThrow(ForbiddenException);

    const catSvc = stubService([
      'create',
      'findAll',
      'findOne',
      'update',
      'remove',
    ]);
    const cats = new CategoriesController(
      catSvc as unknown as CategoriesService,
    );
    await cats.create({ name: 'C1', storeId: 'store-1' }, manager);
    await cats.findAll(manager);
    await cats.findOne('c-1');
    await cats.update('c-1', { name: 'C2' });
    await cats.remove('c-1');

    const prodSvc = stubService([
      'create',
      'importCatalog',
      'findAll',
      'findOne',
      'update',
      'remove',
    ]);
    const prods = new ProductsController(prodSvc as unknown as ProductsService);
    await prods.create(
      { name: 'P1', sku: 'S1', price: 1, storeId: 'store-1' },
      manager,
    );
    await prods.importCatalog(
      {
        storeId: 'store-1',
        dryRun: true,
        rows: [{ sku: 'S2', name: 'P2', price: 2 }],
      },
      manager,
    );
    await prods.findAll({}, manager);
    expect(prodSvc.findAll).toHaveBeenCalledWith({ storeId: 'store-1' });
    await prods.findOne('p-1');
    await prods.update('p-1', { price: 2 });
    await prods.remove('p-1', owner);

    const usersSvc = stubService([
      'create',
      'findAll',
      'findOne',
      'update',
      'remove',
    ]);
    const users = new UsersController(usersSvc as unknown as UsersService);
    await users.create({ email: 'u@b.com', password: 'password123' }, owner);
    await users.findAll({ limit: 10 }, owner);
    await users.findOne('u-1');
    await users.update('u-1', { name: 'N' }, owner);
    await users.remove('u-1', owner);
  });

  it('delegates Inventory, Movements, Counts, Transfers, Purchasing, Customers, SalesOrders, Statistics, and Activity', async () => {
    const invSvc = stubService([
      'create',
      'findAll',
      'findReorderRules',
      'saveReorderRule',
      'findOne',
      'update',
      'remove',
    ]);
    const inv = new InventoryController(invSvc as unknown as InventoryService);
    await inv.create(
      { productId: 'p-1', branchId: 'b-1', quantity: 5 },
      manager,
    );
    await inv.findAll({}, manager);
    await inv.reorderRules({}, manager);
    await inv.saveReorderRule({
      productId: 'p-1',
      branchId: 'b-1',
      minimum: 1,
      target: 5,
    });
    await inv.findOne('i-1');
    await inv.update('i-1', { quantity: 10 }, manager);
    await inv.remove('i-1', owner);

    const movSvc = stubService([
      'create',
      'findAll',
      'findOne',
      'update',
      'remove',
    ]);
    const mov = new StockMovementsController(
      movSvc as unknown as StockMovementsService,
    );
    await mov.create(
      { type: 'IN', quantity: 1, productId: 'p-1', branchId: 'b-1' },
      manager,
    );
    await mov.findAll({}, manager);
    await mov.findOne('m-1');
    mov.update('m-1', { note: 'x' });
    mov.remove('m-1');

    const countSvc = stubService([
      'findAll',
      'findOne',
      'open',
      'submit',
      'review',
    ]);
    const counts = new StockCountsController(
      countSvc as unknown as StockCountsService,
    );
    await counts.findAll({}, manager);
    await counts.findOne('sc-1');
    await counts.open({ branchId: 'b-1', productIds: ['p-1'] }, manager);
    await counts.submit(
      'sc-1',
      { items: [{ productId: 'p-1', counted: 2 }] },
      manager,
    );
    await counts.review(
      'sc-1',
      { decision: 'RECONCILE', reason: 'ok' },
      manager,
    );

    const trSvc = stubService([
      'findAll',
      'create',
      'approve',
      'receive',
      'cancel',
    ]);
    const tr = new StockTransfersController(
      trSvc as unknown as StockTransfersService,
    );
    await tr.findAll({}, manager);
    await tr.create(
      {
        sourceBranchId: 'b-1',
        destinationBranchId: 'b-2',
        items: [{ productId: 'p-1', quantity: 1 }],
      },
      manager,
    );
    await tr.approve('t-1', manager);
    await tr.receive('t-1', manager);
    await tr.cancel('t-1', manager);

    const supSvc = stubService(['findAll', 'create', 'update', 'remove']);
    const sup = new SuppliersController(supSvc as unknown as SuppliersService);
    await sup.findAll({}, manager);
    await sup.create({ storeId: 'store-1', name: 'Sup' }, manager);
    await sup.update('s-1', { name: 'Sup2' });
    await sup.remove('s-1', owner);

    const poSvc = stubService([
      'findAll',
      'findOne',
      'create',
      'receive',
      'cancel',
    ]);
    const po = new PurchaseOrdersController(
      poSvc as unknown as PurchaseOrdersService,
    );
    await po.findAll({}, manager);
    await po.findOne('po-1');
    await po.create(
      {
        orderNumber: 'PO-1',
        branchId: 'b-1',
        supplierId: 's-1',
        items: [{ productId: 'p-1', quantity: 1, unitCost: 2 }],
      },
      manager,
    );
    await po.receive(
      'po-1',
      { receiptId: 'r-1', items: [{ productId: 'p-1', quantity: 1 }] },
      manager,
    );
    await po.cancel('po-1', { reason: 'x' }, manager);

    const custSvc = stubService([
      'create',
      'findAll',
      'directory',
      'segments',
      'createSegment',
      'replaceSegment',
      'removeSegment',
      'purchases',
      'findOne',
      'update',
      'remove',
    ]);
    const cust = new CustomersController(
      custSvc as unknown as CustomersService,
    );
    await cust.create({ name: 'A', storeId: 'store-1' }, manager);
    await cust.findAll({}, manager);
    await cust.directory({}, manager);
    await cust.segments({}, manager);
    await cust.createSegment(
      {
        storeId: 'store-1',
        name: 'VIP',
        minimumPurchases: 1,
        minimumNetSpend: 10,
      },
      manager,
    );
    await cust.replaceSegment('seg-1', {
      name: 'VIP2',
      minimumPurchases: 2,
      minimumNetSpend: 20,
    });
    await cust.removeSegment('seg-1');
    await cust.purchases('c-1', {});
    await cust.findOne('c-1');
    await cust.update('c-1', { name: 'B' });
    await cust.remove('c-1');

    const soiSvc = stubService([
      'create',
      'findAll',
      'findOne',
      'update',
      'remove',
    ]);
    const soi = new SalesOrderItemsController(
      soiSvc as unknown as SalesOrderItemsService,
    );
    await soi.create(
      { salesOrderId: 'o-1', productId: 'p-1', quantity: 1 },
      manager,
    );
    await soi.findAll(manager);
    await soi.findOne('i-1');
    await soi.update('i-1', { quantity: 2 }, manager);
    await soi.remove('i-1', owner);

    const soSvc = stubService([
      'create',
      'findAll',
      'summarize',
      'report',
      'findOne',
      'refund',
      'updateDraftItems',
      'update',
      'remove',
    ]);
    const so = new SalesOrdersController(
      soSvc as unknown as SalesOrdersService,
    );
    await so.create(
      {
        orderNumber: 'SO-1',
        storeId: 'store-1',
        branchId: 'b-1',
        items: [{ productId: 'p-1', quantity: 1 }],
      },
      manager,
    );
    await so.findAll({}, manager);
    await so.summarize(manager);
    await so.report(
      { startDate: '2026-06-01', endDate: '2026-06-02' },
      manager,
    );
    await so.findOne('o-1');
    await so.refund(
      'o-1',
      { refundId: 'r-1', items: [{ salesOrderItemId: 'i-1', quantity: 1 }] },
      manager,
    );
    await so.updateDraftItems(
      'o-1',
      {
        updatedAt: '2026-06-01T00:00:00Z',
        items: [{ productId: 'p-1', quantity: 1 }],
      },
      manager,
    );
    await so.update('o-1', { status: 'COMPLETED' }, manager);
    await so.remove('o-1', owner);

    const statsSvc = stubService(['branchPerformance', 'findAll']);
    const stats = new StatisticsController(
      statsSvc as unknown as StatisticsService,
    );
    await stats.branchPerformance(
      { startDate: '2026-06-01', endDate: '2026-06-02' },
      manager,
    );
    await stats.findAll({ period: 'month' }, manager);

    const actSvc = stubService(['findAll', 'findApiErrors']);
    const act = new ActivityController(actSvc as unknown as ActivityService);
    await act.findAll({}, owner);
    await act.findApiErrors({ errorId: 'e-1' }, owner);

    const shiftSvc = stubService([
      'findAll',
      'open',
      'close',
      'addMovement',
      'zReport',
    ]);
    const shifts = new CashShiftsController(
      shiftSvc as unknown as CashShiftsService,
    );
    await shifts.findAll({}, manager);
    await shifts.open({ branchId: 'b-1', openingFloat: 500 }, manager);
    await shifts.close('cs-1', { countedCash: 750 }, manager);
    await shifts.addMovement(
      'cs-1',
      { type: 'SAFE_DROP', amount: 100 },
      manager,
    );
    await shifts.zReport('cs-1', manager);

    const promoSvc = stubService([
      'findAll',
      'validate',
      'create',
      'update',
      'remove',
    ]);
    const promos = new PromoCodesController(
      promoSvc as unknown as PromoCodesService,
    );
    await promos.findAll({}, manager);
    await promos.validate(
      { storeId: 'store-1', code: 'SAVE10', subtotal: 100 },
      manager,
    );
    await promos.create(
      { storeId: 'store-1', code: 'SAVE10', type: 'PERCENTAGE', value: 10 },
      manager,
    );
    await promos.update('pc-1', { isActive: false }, manager);
    await promos.remove('pc-1', owner);
  });
});
