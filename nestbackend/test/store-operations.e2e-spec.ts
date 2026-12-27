import { randomUUID } from 'node:crypto';
import type { INestApplicationContext } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AppModule } from '../src/app.module';
import { BranchesService } from '../src/branches/branches.service';
import { CashShiftsService } from '../src/cash-shifts/cash-shifts.service';
import { EventsService } from '../src/events/events.service';
import { Role } from '../src/generated/prisma/enums';
import type { CreateHeldCartDto } from '../src/held-carts/dto/held-cart.dto';
import {
  HELD_CART_LIMIT,
  HeldCartsService,
} from '../src/held-carts/held-carts.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { ProductsService } from '../src/products/products.service';
import { SuppliersService } from '../src/purchasing/suppliers.service';
import { SalesOrdersService } from '../src/sales-orders/sales-orders.service';
import { StatisticsService } from '../src/statistics/statistics.service';
import { StockMovementsService } from '../src/stock-movements/stock-movements.service';

const databaseUrl = process.env.STOREPILOT_TEST_DATABASE_URL;
const describeWithDatabase = databaseUrl ? describe : describe.skip;

jest.setTimeout(30_000);

describeWithDatabase('Store operations (e2e)', () => {
  let app: INestApplicationContext;
  let prisma: PrismaService;
  let userId: string;

  beforeAll(async () => {
    if (!databaseUrl || !new URL(databaseUrl).pathname.endsWith('_test')) {
      throw new Error('Use a disposable PostgreSQL database named *_test');
    }
    process.env.DATABASE_URL = databaseUrl;
    process.env.JWT_SECRET = randomUUID();
    // Tests run no background jobs unless they ask for it.
    process.env.JOB_PROCESSING_ENABLED = 'true';
    const module = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = module.createNestApplication({ logger: false });
    await app.init();
    prisma = app.get(PrismaService);
    const user = await prisma.user.create({
      data: {
        email: `operations-${randomUUID()}@storepilot.test`,
        passwordHash: 'not-used',
        role: Role.OWNER,
      },
    });
    userId = user.id;
  });

  afterAll(async () => {
    if (userId) await prisma.user.delete({ where: { id: userId } });
    await app?.close();
    delete process.env.JOB_PROCESSING_ENABLED;
  });

  /** A store with a product that has 20 in stock and is low at 15. */
  async function openStore() {
    const store = await prisma.store.create({
      data: {
        name: `Operations ${randomUUID()}`,
        branches: { create: { name: 'Main' } },
      },
      include: { branches: true },
    });
    const storeId = store.id;
    const branchId = store.branches[0].id;
    const { id: productId } = await prisma.product.create({
      data: { name: 'Beans', sku: randomUUID(), price: 50, cost: 30, storeId },
    });
    await prisma.inventoryStock.create({
      data: { productId, branchId, quantity: 20 },
    });
    await prisma.inventoryReorderRule.create({
      data: { productId, branchId, minimum: 15, target: 40 },
    });
    return { storeId, branchId, productId };
  }

  describe('low stock', () => {
    const jobs = async (storeId: string) =>
      (await prisma.backgroundJob.findMany({ where: { type: 'stock.low' } }))
        .map(({ payload }) => payload as Record<string, unknown>)
        .filter((payload) => payload.storeId === storeId);

    it('is announced once when a sale crosses the minimum', async () => {
      const { storeId, branchId, productId } = await openStore();
      const seen: string[] = [];
      const emit = jest
        .spyOn(app.get(EventsService), 'emit')
        .mockImplementation((store, type) => {
          if (store === storeId) seen.push(type);
        });
      const sell = (quantity: number) =>
        app.get(SalesOrdersService).create(
          {
            orderNumber: randomUUID(),
            storeId,
            branchId,
            items: [{ productId, quantity }],
          },
          userId,
        );
      await sell(4);
      expect(await jobs(storeId)).toEqual([]);
      await sell(2);
      await sell(2);
      expect(await jobs(storeId)).toEqual([
        expect.objectContaining({
          branchId,
          productId,
          quantity: 14,
          minimum: 15,
        }),
      ]);
      // The queue runs the job by itself.
      for (let wait = 0; wait < 100 && !seen.includes('LOW_STOCK'); wait += 1) {
        await new Promise((done) => setTimeout(done, 100));
      }
      emit.mockRestore();
      expect(seen.filter((type) => type === 'LOW_STOCK')).toHaveLength(1);
    });

    it('is announced for stock taken out by hand, not for a refused movement', async () => {
      const { storeId, branchId, productId } = await openStore();
      const remove = (quantity: number) =>
        app
          .get(StockMovementsService)
          .create({ type: 'OUT', quantity, productId, branchId }, userId);
      await expect(remove(21)).rejects.toThrow();
      expect(await jobs(storeId)).toEqual([]);
      await remove(5);
      expect(await jobs(storeId)).toHaveLength(1);
    });
  });

  it('ends the alert of a cash variance once it is reviewed', async () => {
    const { storeId, branchId } = await openStore();
    const variances = [5, -5, 10, -10, 0];
    await prisma.cashShift.createMany({
      data: variances.map((variance) => ({
        branchId,
        status: 'CLOSED',
        openingFloat: 0,
        closedAt: new Date(),
        variance,
      })),
    });
    const alerts = () => app.get(StatisticsService).operationalAlerts(storeId);
    expect(await alerts()).toMatchObject({ total: 4, cashVarianceShifts: 4 });

    const shifts = app.get(CashShiftsService);
    const owner = { userId, email: 'owner@storepilot.test', role: Role.OWNER };
    const [first, ...others] = await shifts.findAll(
      { storeId, needsReview: true },
      owner,
    );
    expect(others).toHaveLength(3);
    const reviewed = await shifts.review(first.id, { note: 'Counted' }, owner);
    expect(reviewed).toMatchObject({
      reviewNote: 'Counted',
      reviewedBy: { id: userId },
    });
    expect(reviewed.reviewedBy).not.toHaveProperty('passwordHash');
    expect(await alerts()).toMatchObject({ total: 3, cashVarianceShifts: 3 });
    expect(
      await prisma.activityEvent.count({
        where: { action: 'CASH_SHIFT_REVIEWED', subjectId: first.id },
      }),
    ).toBe(1);
  });

  it('brings back archived products, branches and suppliers', async () => {
    const { storeId, branchId, productId } = await openStore();
    const supplier = await prisma.supplier.create({
      data: { name: 'Roaster', storeId },
    });
    const cases = [
      [app.get(ProductsService), productId, 'PRODUCT_RESTORED'],
      [app.get(BranchesService), branchId, 'BRANCH_RESTORED'],
      [app.get(SuppliersService), supplier.id, 'SUPPLIER_RESTORED'],
    ] as const;
    for (const [service, id, action] of cases) {
      await service.remove(id, userId);
      expect(await service.restore(id, userId)).toMatchObject({
        archivedAt: null,
      });
      // The second one changes nothing.
      await service.restore(id, userId);
      expect(
        await prisma.activityEvent.count({ where: { action, subjectId: id } }),
      ).toBe(1);
    }
    expect(
      await prisma.product.findUniqueOrThrow({ where: { id: productId } }),
    ).toMatchObject({ isActive: true });
  });

  describe('held carts', () => {
    const cart = (branchId: string, productId: string): CreateHeldCartDto => ({
      branchId,
      label: 'Malee',
      form: {
        orderNumber: 'SO-1',
        status: 'COMPLETED',
        paymentMethod: 'CASH',
        splitPayment: false,
        secondaryPaymentMethod: 'QR',
        secondaryPaymentAmount: '0',
        discountAmount: '0',
        promoCode: '',
        pointsToRedeem: '0',
        giftCardCode: '',
        lines: [{ productId, quantity: '2' }],
      },
    });

    it('lets only one register resume a cart', async () => {
      const { storeId, branchId, productId } = await openStore();
      const carts = app.get(HeldCartsService);
      const { id } = await carts.create(cart(branchId, productId), userId);
      expect(await carts.findAll({ storeId })).toHaveLength(1);
      const replies = await Promise.allSettled([
        carts.take(id),
        carts.take(id),
      ]);
      expect(replies.map(({ status }) => status).sort()).toEqual([
        'fulfilled',
        'rejected',
      ]);
      const taken = replies.find((reply) => reply.status === 'fulfilled');
      expect(taken?.value.form).toMatchObject({
        lines: [{ productId, quantity: '2' }],
      });
      expect(await carts.findAll({ storeId })).toEqual([]);
    });

    it('stops at the limit, also for carts held at the same time', async () => {
      const { storeId, branchId, productId } = await openStore();
      const input = cart(branchId, productId);
      await prisma.heldCart.createMany({
        data: Array.from({ length: HELD_CART_LIMIT - 1 }, () => ({
          storeId,
          branchId,
          label: 'Held',
          form: {},
        })),
      });
      const carts = app.get(HeldCartsService);
      await Promise.allSettled([
        carts.create(input, userId),
        carts.create(input, userId),
      ]);
      expect(await prisma.heldCart.count({ where: { branchId } })).toBe(
        HELD_CART_LIMIT,
      );
    });
  });
});
