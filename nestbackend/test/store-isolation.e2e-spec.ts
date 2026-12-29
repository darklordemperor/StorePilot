import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Server } from 'node:http';
import { type INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { GUARDS_METADATA, METHOD_METADATA } from '@nestjs/common/constants';
import { MetadataScanner, ModulesContainer, Reflector } from '@nestjs/core';
import { JwtAuthGuard } from '../src/auth/jwt-auth.guard';
import { ROLES_KEY } from '../src/auth/roles.decorator';
import { RolesGuard } from '../src/auth/roles.guard';
import { Test } from '@nestjs/testing';
import { apiValidation } from '../src/common/api-validation';
import { ApiExceptionFilter } from '../src/common/filters/api-exception.filter';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { InventoryDomainService } from '../src/inventory/inventory-domain.service';
import { Role, StockMovementType } from '../src/generated/prisma/enums';
import { PrismaService } from '../src/prisma/prisma.service';

const databaseUrl = process.env.STOREPILOT_TEST_DATABASE_URL;
const describeWithDatabase = databaseUrl ? describe : describe.skip;

describeWithDatabase('Store isolation (e2e)', () => {
  let app: INestApplication;
  let logDir: string;
  const originalLog = process.env.API_ERROR_LOG_FILE;
  let prisma: PrismaService;
  const storeIds: string[] = [];
  const userIds: string[] = [];

  /** One record of every kind in a store of its own. */
  async function createStore(name: string) {
    const store = await prisma.store.create({ data: { name } });
    const storeId = store.id;
    storeIds.push(storeId);
    const [branch, other, category, customer, segment, supplier, product] =
      await Promise.all([
        prisma.branch.create({ data: { storeId, name: 'Main' } }),
        prisma.branch.create({ data: { storeId, name: 'Second' } }),
        prisma.category.create({ data: { storeId, name: 'Drinks' } }),
        prisma.customer.create({ data: { storeId, name: 'Customer' } }),
        prisma.customerSegment.create({ data: { storeId, name: 'Regulars' } }),
        prisma.supplier.create({ data: { storeId, name: 'Supplier' } }),
        prisma.product.create({
          data: { storeId, name: 'Tea', sku: randomUUID(), price: 5 },
        }),
      ]);
    const [branchId, productId] = [branch.id, product.id];
    const order = await prisma.salesOrder.create({
      data: {
        storeId,
        branchId,
        orderNumber: randomUUID(),
        status: 'DRAFT',
        totalAmount: 5,
        items: {
          create: { productId, quantity: 1, unitPrice: 5, lineTotal: 5 },
        },
      },
      include: { items: true },
    });
    const [stock, movement, count, transfer, purchase, heldCart, shift] =
      await Promise.all([
        prisma.inventoryStock.create({ data: { branchId, productId } }),
        prisma.stockMovement.create({
          data: {
            branchId,
            productId,
            quantity: 1,
            type: StockMovementType.ADJUSTMENT,
          },
        }),
        prisma.stockCount.create({ data: { branchId } }),
        prisma.stockTransfer.create({
          data: { sourceBranchId: branchId, destinationBranchId: other.id },
        }),
        prisma.purchaseOrder.create({
          data: {
            branchId,
            supplierId: supplier.id,
            orderNumber: randomUUID(),
          },
        }),
        prisma.heldCart.create({
          data: { storeId, branchId, label: 'Held', form: {} },
        }),
        prisma.cashShift.create({
          data: { branchId, status: 'CLOSED', openingFloat: 0, variance: 5 },
        }),
      ]);
    return {
      id: storeId,
      branch: branchId,
      otherBranch: other.id,
      category: category.id,
      customer: customer.id,
      segment: segment.id,
      supplier: supplier.id,
      product: productId,
      order: order.id,
      item: order.items[0].id,
      stock: stock.id,
      movement: movement.id,
      count: count.id,
      transfer: transfer.id,
      purchase: purchase.id,
      heldCart: heldCart.id,
      shift: shift.id,
    };
  }

  async function createUser(role: Role, storeId: string | null) {
    const user = await prisma.user.create({
      data: {
        email: `${randomUUID()}@storepilot.test`,
        passwordHash: 'unused',
        role,
        storeId,
      },
    });
    userIds.push(user.id);
    const sid = randomUUID();
    await prisma.refreshToken.create({
      data: {
        userId: user.id,
        familyId: sid,
        tokenHash: sid,
        expiresAt: new Date(Date.now() + 3_600_000),
      },
    });
    const token = app
      .get(JwtService, { strict: false })
      .sign({ sub: user.id, email: user.email, role, sid });
    const send = (method: string, path: string, body?: object) => {
      const http = request(app.getHttpServer() as Server);
      const verb = method.toLowerCase() as 'get' | 'post' | 'patch';
      return http[verb](path).auth(token, { type: 'bearer' }).send(body);
    };
    return { id: user.id, send };
  }

  type StoreRecords = Awaited<ReturnType<typeof createStore>>;
  let mine: StoreRecords;
  let theirs: StoreRecords;

  beforeAll(async () => {
    if (!databaseUrl || !new URL(databaseUrl).pathname.endsWith('_test')) {
      throw new Error('Use a disposable PostgreSQL database named *_test');
    }
    process.env.DATABASE_URL = databaseUrl;
    logDir = mkdtempSync(join(tmpdir(), 'pilot-audit-'));
    process.env.API_ERROR_LOG_FILE = join(logDir, 'errors.jsonl');
    process.env.JWT_SECRET = randomUUID();
    process.env.THROTTLE_DISABLED = 'true';
    const module = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = module.createNestApplication({ logger: false });
    app.useGlobalPipes(apiValidation);
    app.useGlobalFilters(new ApiExceptionFilter());
    await app.listen(0, '127.0.0.1');
    prisma = app.get(PrismaService);
    [mine, theirs] = await Promise.all([
      createStore('Isolation A'),
      createStore('Isolation B'),
    ]);
  });

  afterAll(async () => {
    if (originalLog === undefined) delete process.env.API_ERROR_LOG_FILE;
    else process.env.API_ERROR_LOG_FILE = originalLog;
    if (logDir) rmSync(logDir, { recursive: true, force: true });
    const inStores = { storeId: { in: storeIds } };
    const branch = inStores;
    await prisma?.user.deleteMany({ where: { id: { in: userIds } } });
    await prisma?.stockMovement.deleteMany({ where: { branch } });
    await prisma?.stockCount.deleteMany({ where: { branch } });
    await prisma?.purchaseOrder.deleteMany({ where: { branch } });
    await prisma?.stockTransfer.deleteMany({
      where: { sourceBranch: inStores },
    });
    await prisma?.expense.deleteMany({ where: inStores });
    await prisma?.salesRefund.deleteMany({ where: { branch } });
    await prisma?.salesOrder.deleteMany({ where: inStores });
    await prisma?.cashShift.deleteMany({ where: { branch } });
    await prisma?.inventoryStock.deleteMany({ where: { branch } });
    await prisma?.store.deleteMany({ where: { id: { in: storeIds } } });
    await app?.close();
  });

  it('scopes CRM analytics and reconciles retained revenue, temporal segments and points', async () => {
    const shop = await createStore('CRM');
    const storeId = shop.id;
    const customerId = shop.customer;
    const manager = await createUser(Role.MANAGER, storeId);
    const staff = await createUser(Role.STAFF, storeId);
    const owner = await createUser(Role.OWNER, null);
    await prisma.store.update({
      where: { id: storeId },
      data: { timezone: 'UTC' },
    });
    const ago = (days: number) => new Date(Date.now() - days * 86400000);
    const report = '/crm/report?storeId=' + storeId;
    const profile = '/crm/profile?customerId=' + customerId;
    await staff.send('GET', report).expect(403);
    await staff.send('GET', profile).expect(403);
    await manager.send('GET', '/crm/report?storeId=' + theirs.id).expect(403);
    await manager
      .send('GET', '/crm/profile?customerId=' + theirs.customer)
      .expect(404);
    await owner.send('GET', '/crm/report').expect(400);
    await manager.send('GET', profile + '&days=31').expect(400);
    await manager.send('GET', report + '&idle=28').expect(400);
    await prisma.product.update({
      where: { id: shop.product },
      data: { categoryId: shop.category },
    });
    const orderNumber = randomUUID();
    await prisma.salesOrder.create({
      data: {
        storeId,
        customerId,
        orderNumber,
        branchId: shop.branch,
        completedAt: ago(40),
        totalAmount: 214,
        refundedAmount: 107,
        taxAmount: 14,
        items: {
          create: {
            productId: shop.product,
            quantity: 2,
            refundedQuantity: 1,
            unitPrice: 100,
            unitCost: 60.05,
            lineTotal: 200,
          },
        },
        refunds: {
          create: {
            orderNumber,
            branchId: shop.branch,
            createdAt: ago(4),
            amount: 107,
          },
        },
      },
    });
    await prisma.customerPointEntry.create({
      data: { customerId, points: 20, type: 'EARN', createdAt: ago(2) },
    });
    const result = await manager.send('GET', profile).expect(200);
    expect(result.body).toMatchObject({
      retained: '107.00',
      profit: '39.95',
      average: '107.00',
      points: 20,
      categories: [{ name: 'Drinks', units: 1 }],
      events: [{ kind: 'points' }, { kind: 'refund' }, { kind: 'sale' }],
    });
    expect(
      (await manager.send('GET', profile + '&days=30').expect(200)).body,
    ).toMatchObject({ retained: '0.00', count: 0 });
    const summary = await owner
      .send('GET', report + '&frequency=1&monetary=150')
      .expect(200);
    expect(summary.body).toMatchObject({
      count: 1,
      items: [
        {
          revenue: '107.00',
          profit: '39.95',
          path: ['NONE', 'CHAMPION', 'DORMANT'],
        },
      ],
    });
    const save = '/crm/snapshots?storeId=' + storeId;
    await staff.send('POST', save).expect(403);
    await manager
      .send('POST', '/crm/snapshots?storeId=' + theirs.id)
      .expect(403);
    expect((await manager.send('POST', save).expect(201)).body).toEqual({
      count: 1,
    });
    expect((await manager.send('POST', save).expect(201)).body).toEqual({
      count: 0,
    });
    expect((await manager.send('GET', profile).expect(200)).body).toMatchObject(
      {
        snapshots: [
          { policy: '14/28/3/100', path: ['NONE', 'ACTIVE', 'DORMANT'] },
        ],
      },
    );
    const monday = ago(40);
    monday.setUTCDate(monday.getUTCDate() - ((monday.getUTCDay() + 6) % 7));
    const start = monday.toISOString().slice(0, 10);
    expect(
      (
        await manager
          .send('GET', report + '&unit=week&cohort=' + start + '&column=0')
          .expect(200)
      ).body,
    ).toMatchObject({ count: 1 });
  });

  it('isolates loyalty, affinity and one-time expiry under concurrent submission', async () => {
    const s = await createStore('Affinity'),
      storeId = s.id,
      customerId = s.customer;
    const user = await createUser(Role.MANAGER, storeId);
    const a = await prisma.product.update({
      where: { id: s.product },
      data: { categoryId: s.category },
    });
    const b = await prisma.product.create({
      data: {
        storeId,
        categoryId: s.category,
        sku: randomUUID(),
        name: 'Cup',
        price: 9,
      },
    });
    const extra = await prisma.product.create({
      data: { storeId, sku: randomUUID(), name: 'Other', price: 9 },
    });
    for (const [i, ids] of [
      [a.id],
      [a.id, b.id],
      [a.id, b.id],
      [extra.id],
      [extra.id],
    ].entries()) {
      await prisma.salesOrder.create({
        data: {
          storeId,
          customerId: i === 0 ? customerId : null,
          branchId: s.branch,
          orderNumber: randomUUID(),
          completedAt: new Date(),
          totalAmount: 5,
          items: {
            create: ids.map((productId) => ({
              productId,
              quantity: 1,
              unitPrice: 5,
              lineTotal: 5,
            })),
          },
        },
      });
    }
    await prisma.customerPointEntry.create({
      data: {
        customerId,
        points: 21,
        type: 'EARN',
        createdAt: new Date(Date.now() - 366 * 86400000),
      },
    });
    const route = '/crm/benefits?storeId=' + storeId + '&customerId=';
    await user.send('GET', route + theirs.customer).expect(404);
    const res = await user.send('GET', route + customerId).expect(200);
    expect(res.body).toMatchObject({
      expirable: 21,
      liability: '21.00',
      complements: [{ sku: b.sku, lift: 1.6667 }],
      alternatives: [{ sku: b.sku }],
    });
    const expire = () =>
      user.send('POST', '/crm/expire', { storeId, customerId, expected: 21 });
    const requests = await Promise.all([expire(), expire()]);
    expect(requests.map((r) => r.status).sort()).toEqual([201, 409]);
    expect((await user.send('GET', route + customerId)).body).toMatchObject({
      balance: 0,
      expirable: 0,
    });
  });
  it('rechecks audience and consent, reserves personal codes once and measures assigned arms', async () => {
    const s = await createStore('Marketing'),
      storeId = s.id;
    const user = await createUser(Role.MANAGER, storeId);
    const staff = await createUser(Role.STAFF, storeId);
    const second = await prisma.customer.create({
      data: { storeId, name: 'Other' },
    });
    const consent = (customerId: string, enabled: boolean) =>
      user.send('POST', '/crm/consent', { storeId, customerId, enabled });
    const terms = {
      storeId,
      name: 'Offer',
      budget: 10,
      cost: 2,
      discount: 1,
      segment: 'ALL',
      startsAt: new Date(Date.now() + 3600000).toISOString(),
      endsAt: new Date(Date.now() + 7200000).toISOString(),
    };
    const preview = () => user.send('POST', '/crm/preview', terms).expect(201);
    await staff.send('POST', '/crm/preview', terms).expect(403);
    await consent(theirs.customer, true).expect(404);
    expect((await preview()).body).toMatchObject({ eligible: 0 });
    await consent(second.id, true).expect(201);
    await consent(s.customer, true).expect(201);
    const p = await preview();
    expect(p.body).toMatchObject({
      eligible: 2,
      treated: 1,
      control: 1,
      reserved: '3.00',
    });
    const quote = (p.body as { quote: string }).quote;
    const save = () => user.send('POST', '/crm/campaigns', { ...terms, quote });
    await consent(second.id, false);
    await save().expect(409);
    await consent(second.id, true);
    await save().expect(201);
    await save().expect(201);
    expect(await prisma.promoCode.count({ where: { storeId } })).toBe(1);
    const { customerId, promoId } = await prisma.crmMember.findFirstOrThrow({
      where: { campaignId: quote, promoId: { not: null } },
    });
    const startsAt = new Date(Date.now() - 60000);
    const promo = await prisma.promoCode.update({
      where: { id: promoId! },
      data: { startsAt },
    });
    await prisma.crmCampaign.update({
      where: { id: quote },
      data: { startsAt },
    });
    await prisma.inventoryStock.update({
      where: { id: s.stock },
      data: { quantity: 10 },
    });
    const buy = (id: string) =>
      user.send('POST', '/sales-orders', {
        orderNumber: randomUUID(),
        storeId,
        branchId: s.branch,
        customerId: id,
        promoCode: promo.code,
        items: [{ productId: s.product, quantity: 1 }],
      });
    await buy(customerId === second.id ? s.customer : second.id).expect(400);
    await consent(customerId, false);
    await buy(customerId).expect(400);
    await consent(customerId, true);
    await buy(customerId).expect(201);
    await buy(customerId).expect(400);
    const results = await user
      .send('GET', '/crm/campaigns?storeId=' + storeId)
      .expect(200);
    expect(results.body).toMatchObject({
      items: [
        {
          metrics: {
            treatment: { buyers: 1 },
            control: { buyers: 0 },
            spend: '3.00',
            revenueLift: '4.00',
          },
        },
      ],
    });
  });

  async function supplyFixture() {
    const shop = await createStore('Supply');
    const manager = await createUser(Role.MANAGER, shop.id);
    const inventory = app.get(InventoryDomainService);
    await prisma.supplier.update({
      where: { id: shop.supplier },
      data: { minimumOrderUnits: 11, packSize: 4 },
    });
    const product = await prisma.product.create({
      data: {
        storeId: shop.id,
        sku: randomUUID(),
        name: 'Plan',
        cost: 5,
        preferredSupplierId: shop.supplier,
      },
    });
    const stock = await prisma.$transaction((tx) =>
      inventory.createBalance(
        tx,
        { branchId: shop.branch, productId: product.id, quantity: 1 },
        manager.id,
      ),
    );
    const params = '?branchId=' + shop.branch + '&productId=' + product.id;
    return { shop, manager, inventory, product, stock, params };
  }

  it('checks supply permissions, pack and budget and serializes confirmations and retries', async () => {
    const { shop, manager, params, product } = await supplyFixture();
    const staff = await createUser(Role.STAFF, shop.id);
    const read = '/supply/plan' + params;
    const write = '/supply/confirm' + params;
    await staff.send('GET', read).expect(403);
    await manager
      .send('GET', read + '&sourceBranchId=' + theirs.branch)
      .expect(404);
    await manager.send('GET', read + '&storeId=' + theirs.id).expect(403);
    await manager.send('GET', read + '&days=31').expect(400);
    const budget = await manager.send('GET', read + '&budget=59').expect(200);
    expect(budget.body).toMatchObject({
      total: '0.00',
      orders: [],
      items: [{ issue: 'BUDGET' }],
    });
    const preview = await manager.send('GET', read).expect(200);
    expect(preview.body).toMatchObject({
      total: '60.00',
      items: [
        {
          shortage: 10,
          kpi: { ledgerMatches: true, sold: null },
          purchase: { quantity: 12 },
        },
      ],
    });
    const { quote } = preview.body as { quote: string };
    const input = { quote, requestId: randomUUID(), confirmed: true };
    await staff.send('POST', write, input).expect(403);
    await prisma.product.update({
      where: { id: product.id },
      data: { cost: 6 },
    });
    await manager.send('POST', write, input).expect(409);
    await prisma.product.update({
      where: { id: product.id },
      data: { cost: 5 },
    });
    await manager
      .send('POST', write, { ...input, confirmed: false })
      .expect(400);
    const results = await Promise.all([
      manager.send('POST', write, input),
      manager.send('POST', write, input),
    ]);
    expect(results.map((r) => r.status)).toEqual([201, 201]);
    expect(results[0].body).toEqual(results[1].body);
    await manager
      .send('POST', write, { ...input, requestId: randomUUID() })
      .expect(409);
    await manager.send('POST', write + '&days=90', input).expect(409);
    const orders = await prisma.purchaseOrder.findMany({
      where: { items: { some: { productId: product.id } } },
    });
    expect(orders).toHaveLength(1);
    await prisma.supplier.update({
      where: { id: shop.supplier },
      data: { leadTimeDays: 12 },
    });
    expect(
      (
        await prisma.purchaseOrder.findUniqueOrThrow({
          where: { id: orders[0].id },
        })
      ).promisedDays,
    ).toBe(3);
    const after = await manager.send('GET', read).expect(200);
    expect(after.body).toMatchObject({
      orders: [],
      items: [{ position: 13, flow: { ordered: 12 } }],
    });
    const receipt = (quantity: number) =>
      manager
        .send('POST', '/purchase-orders/' + orders[0].id + '/receipts', {
          receiptId: randomUUID(),
          items: [{ productId: product.id, quantity }],
        })
        .expect(201);
    await receipt(5);
    const partial = await manager.send('GET', read).expect(200);
    expect(partial.body).toMatchObject({
      orders: [],
      items: [{ quantity: 6, position: 13, flow: { ordered: 7 } }],
    });
    await receipt(7);
    const complete = await manager.send('GET', read).expect(200);
    expect(complete.body).toMatchObject({
      orders: [],
      items: [
        {
          quantity: 13,
          position: 13,
          supplier: { samples: 1, partialPct: 50, otifPct: 100 },
        },
      ],
    });
  });

  it('protects planned transfers under contention and rolls back stale donor balances', async () => {
    const { shop, manager, inventory, product, params } = await supplyFixture();
    const donor = await prisma.$transaction((tx) =>
      inventory.createBalance(
        tx,
        { branchId: shop.otherBranch, productId: product.id, quantity: 21 },
        manager.id,
      ),
    );
    const query =
      params + '&sourceBranchId=' + shop.otherBranch + '&transferUnitCost=1';
    const preview = await manager
      .send('GET', '/supply/plan' + query)
      .expect(200);
    expect(preview.body).toMatchObject({
      orders: [],
      total: '10.00',
      transfers: [{ reserveFloor: 11, quantity: 10 }],
    });
    const { quote } = preview.body as { quote: string };
    const post = () =>
      manager.send('POST', '/supply/confirm' + query, {
        quote,
        confirmed: true,
        requestId: randomUUID(),
      });
    const both = await Promise.all([post(), post()]);
    expect(both.map((r) => r.status).sort()).toEqual([201, 409]);
    const { transferId } = both.find((r) => r.status === 201)!.body as {
      transferId: string;
    };
    const route = '/stock-transfers/' + transferId;
    await manager.send('PATCH', route + '/approve').expect(200);
    const update = (quantity: number) =>
      prisma.$transaction((tx) =>
        inventory.updateBalance(tx, donor.id, quantity, manager.id),
      );
    await update(20);
    await manager.send('PATCH', route + '/receive').expect(400);
    expect(
      await prisma.stockMovement.count({
        where: { stockTransferId: transferId },
      }),
    ).toBe(0);
    expect(
      (
        await prisma.inventoryStock.findUniqueOrThrow({
          where: { id: donor.id },
        })
      ).quantity,
    ).toBe(20);
    await update(21);
    await Promise.all([
      manager.send('PATCH', route + '/receive').expect(200),
      manager.send('PATCH', route + '/receive').expect(200),
    ]);
    expect(
      await prisma.stockMovement.count({
        where: { stockTransferId: transferId },
      }),
    ).toBe(2);
    const end = await manager.send('GET', '/supply/plan' + query).expect(200);
    expect(end.body).toMatchObject({
      items: [
        { quantity: 11, kpi: { ledgerBalance: 11, ledgerMatches: true } },
      ],
      orders: [],
      transfers: [],
    });
    expect(
      (
        await prisma.inventoryStock.findUniqueOrThrow({
          where: { id: donor.id },
        })
      ).quantity,
    ).toBe(11);
  });

  it('scopes forecasting to authorized stores and validates branch and policy', async () => {
    const manager = await createUser(Role.MANAGER, mine.id);
    const staff = await createUser(Role.STAFF, mine.id);
    const url = '/statistics/forecast?branchId=' + mine.branch;
    await staff.send('GET', url).expect(403);
    await manager.send('GET', url + '&storeId=' + theirs.id).expect(403);
    await manager
      .send('GET', '/statistics/forecast?branchId=' + theirs.branch)
      .expect(404);
    await manager.send('GET', url + '&leadDays=0').expect(400);
    await manager.send('GET', url + '&limit=101').expect(400);
    const empty = await manager.send('GET', url).expect(200);
    expect(empty.body).toMatchObject({
      sales: null,
      audit: { ready: false },
      items: [{ reorder: null }],
    });
  });

  it('groups tied customers across branches excluding guests and returns', async () => {
    const shop = await createStore('Segments');
    const manager = await createUser(Role.MANAGER, shop.id);
    const storeId = shop.id;
    await prisma.store.update({
      where: { id: storeId },
      data: { timezone: 'UTC' },
    });
    const second = await prisma.customer.create({
      data: { storeId, name: 'Second' },
    });
    const purchase = (
      customerId: string | null,
      days: number,
      amount: number,
    ) => ({
      storeId,
      customerId,
      branchId: shop.otherBranch,
      orderNumber: randomUUID(),
      completedAt: new Date(Date.now() - days * 86400000),
      totalAmount: amount,
      refundedAmount: 10,
    });
    await prisma.salesOrder.createMany({
      data: [
        ...[shop.customer, second.id].flatMap((id) => [
          purchase(id, 14, 50),
          purchase(id, 20, 40),
          purchase(id, 28, 40),
        ]),
        purchase(null, 1, 500),
        purchase(shop.customer, 2, 10),
        { ...purchase(second.id, 1, 100), status: 'REFUNDED' },
        {
          ...purchase(theirs.customer, 3, 400),
          storeId: theirs.id,
          branchId: theirs.branch,
        },
      ],
    });
    const result = await manager
      .send('GET', '/statistics/forecast?branchId=' + shop.branch)
      .expect(200);
    expect(result.body).toMatchObject({
      storeSegments: [
        {
          segment: 'CHAMPION',
          customers: 2,
          orders: 6,
          retained: '200.00',
          meanRecency: 14,
        },
      ],
    });
  });

  it('forecasts retained sales and units and deducts only outstanding purchases', async () => {
    const shop = await createStore('Forecast');
    await prisma.product.update({
      where: { id: shop.product },
      data: { sku: 'TEA' },
    });
    const manager = await createUser(Role.MANAGER, shop.id);
    const storeId = shop.id,
      branchId = shop.branch,
      productId = shop.product;
    await prisma.store.update({
      where: { id: storeId },
      data: { timezone: 'UTC' },
    });
    const midnight = new Date();
    midnight.setUTCHours(0, 0, 0, 0);
    const ago = (days: number) =>
      new Date(midnight.getTime() - 86400000 * days);
    await prisma.inventoryStock.update({
      where: { id: shop.stock },
      data: { createdAt: ago(100), quantity: 2 },
    });
    await prisma.purchaseOrder.update({
      where: { id: shop.purchase },
      data: {
        status: 'PARTIALLY_RECEIVED',
        items: {
          create: { productId, quantity: 8, receivedQuantity: 3, unitCost: 1 },
        },
      },
    });
    const orders = Array.from({ length: 29 }, (_, i) => ({
      id: randomUUID(),
      storeId,
      branchId,
      orderNumber: randomUUID(),
      completedAt: ago(i),
      totalAmount: i === 0 ? 999 : 10,
      refundedAmount: 5,
    }));
    await prisma.salesOrder.createMany({ data: orders });
    await prisma.salesOrderItem.createMany({
      data: orders.map((o) => ({
        salesOrderId: o.id,
        productId,
        quantity: 2,
        refundedQuantity: 1,
        unitCost: 2,
        unitPrice: 5,
        lineTotal: 10,
      })),
    });
    const old = await prisma.product.create({
      data: { storeId, name: 'Old', sku: '000', cost: 2.55 },
    });
    await prisma.inventoryStock.create({
      data: { productId: old.id, branchId, quantity: 3, createdAt: ago(90) },
    });
    await prisma.expense.create({
      data: {
        storeId,
        branchId,
        category: 'RENT',
        description: 'Allocation',
        amount: 14,
        incurredAt: ago(10),
      },
    });
    const url = '/statistics/forecast?branchId=' + branchId + '&limit=1';
    const first = await manager.send('GET', url).expect(200);
    expect(first.body).toMatchObject({
      sales: { days7: '35.00', days30: '150.00', days90: '450.00' },
      audit: { ready: true, activeDays: 28 },
      margins: {
        branch: {
          net: '140.00',
          cogs: '56.00',
          expenses: '14.00',
          profit: '70.00',
        },
        products: [{ sku: 'TEA', profit: '70.00' }],
        categories: [{ profit: '70.00' }],
      },
      hasNext: true,
      items: [
        {
          sku: '000',
          age: { status: 'DEAD', tiedCost: '7.65' },
          reorder: null,
        },
      ],
    });
    const second = await manager.send('GET', url + '&page=2').expect(200);
    expect(second.body).toMatchObject({
      hasNext: false,
      items: [
        {
          productId,
          incoming: 5,
          forecast: { units: 28, projected: { days7: 7 } },
          reorder: { suggested: 4 },
        },
      ],
    });
  });

  const reads = (store: StoreRecords) => [
    `/sales-orders/${store.order}`,
    `/sales-order-items/${store.item}`,
    `/customers/${store.customer}`,
    `/customers/${store.customer}/points`,
    `/customers/${store.customer}/purchases`,
    `/products/${store.product}`,
    `/categories/${store.category}`,
    `/branches/${store.branch}`,
    `/inventory-stock/${store.stock}`,
    `/stock-movements/${store.movement}`,
    `/stock-counts/${store.count}`,
    `/purchase-orders/${store.purchase}`,
  ];

  it('authenticates before enforcing every declared HTTP role policy', () => {
    const reflector = app.get(Reflector);
    const scanner = new MetadataScanner();
    const checked = new Set<string>();
    for (const module of app.get(ModulesContainer).values()) {
      for (const { metatype: controller } of module.controllers.values()) {
        if (!controller) continue;
        const prototype = controller.prototype as Record<
          string,
          (...args: never[]) => unknown
        >;
        for (const name of scanner.getAllMethodNames(prototype)) {
          const handler = prototype[name];
          if (!Reflect.hasMetadata(METHOD_METADATA, handler)) continue;
          const roles = reflector.getAllAndOverride<Role[]>(ROLES_KEY, [
            handler,
            controller,
          ]);
          if (roles === undefined) continue;
          const route = controller.name + '.' + name;
          const guards = [controller, handler].flatMap(
            (target) =>
              (Reflect.getMetadata(GUARDS_METADATA, target) as
                | unknown[]
                | undefined) ?? [],
          );
          const auth = guards.indexOf(JwtAuthGuard);
          const rbac = guards.indexOf(RolesGuard);
          if (!roles.length || auth < 0 || rbac <= auth)
            throw new Error('Missing role enforcement on ' + route);
          checked.add(route);
        }
      }
    }
    expect([...checked]).toEqual(
      expect.arrayContaining([
        'ApiKeysController.rotate',
        'UsersController.update',
        'SalesOrdersController.update',
      ]),
    );
  });

  it('scopes financial evidence and atomically reviews one version once', async () => {
    const manager = await createUser(Role.MANAGER, mine.id);
    const other = await createUser(Role.OWNER, theirs.id);
    const staff = await createUser(Role.STAFF, mine.id);
    const seen = new Date('2026-01-01T17:00:00Z');
    const row = await prisma.financeFinding.create({
      data: {
        storeId: mine.id,
        branchId: mine.branch,
        code: 'SHIFT_EXPECTED',
        subject: mine.shift,
        expected: '10',
        actual: '11',
        lastSeen: seen,
      },
    });
    const path = '/finance/' + row.id;
    expect((await staff.send('GET', '/finance')).status).toBe(403);
    expect((await other.send('GET', path)).status).toBe(404);
    expect(
      (await manager.send('GET', '/finance?storeId=' + theirs.id)).status,
    ).toBe(403);
    expect(
      (await manager.send('GET', '/finance?branchId=' + theirs.branch)).body,
    ).toMatchObject({ items: [] });
    expect(
      (await manager.send('GET', '/finance?endDate=2026-01-01')).body,
    ).toMatchObject({ items: [] });
    expect(
      (
        await manager.send(
          'GET',
          '/finance?startDate=2026-01-02&branchId=' + mine.branch,
        )
      ).body,
    ).toMatchObject({ items: [{ id: row.id }] });
    const review = path + '/reviews';
    const input = { version: 1, note: 'Checked drawer' };
    expect((await other.send('POST', review, input)).status).toBe(404);
    expect((await staff.send('POST', review, input)).status).toBe(403);
    expect(
      (await manager.send('POST', review, { ...input, note: '  ' })).status,
    ).toBe(400);
    expect(
      (await manager.send('POST', review, { ...input, version: 2 })).status,
    ).toBe(409);
    const responses = await Promise.all([
      manager.send('POST', review, input),
      manager.send('POST', review, input),
    ]);
    expect(responses.map((x) => x.status).sort()).toEqual([201, 409]);
    expect((await manager.send('GET', path)).body).toMatchObject({
      reviews: [
        { ...input, actorId: manager.id, expected: '10', actual: '11' },
      ],
    });
  });

  it('rejects invalid nested writes before changing stock or sales', async () => {
    const manager = await createUser(Role.MANAGER, mine.id);
    const snapshot = async () => ({
      sales: await prisma.salesOrder.findMany({
        where: { storeId: mine.id },
        orderBy: { id: 'asc' },
      }),
      stock: await prisma.inventoryStock.findMany({
        where: { branchId: mine.branch },
        orderBy: { id: 'asc' },
      }),
      movements: await prisma.stockMovement.count({
        where: { branchId: mine.branch },
      }),
    });
    const before = await snapshot();
    const line = { productId: mine.product, quantity: 1 };
    for (const item of [
      { ...line, unitPrice: 1.12501 },
      { ...line, unsupported: true },
    ]) {
      const rejected = await manager.send('POST', '/sales-orders', {
        storeId: mine.id,
        branchId: mine.branch,
        items: [item],
        orderNumber: 'regression',
      });
      expect(rejected.status).toBe(400);
      expect(Object.keys(rejected.body as object).sort()).toEqual([
        'code',
        'message',
        'path',
        'statusCode',
        'timestamp',
      ]);
    }
    expect(await snapshot()).toEqual(before);
  });

  it('only shows a scoped owner their own audit records and denies staff mutations', async () => {
    const owner = await createUser(Role.OWNER, mine.id);
    const other = await createUser(Role.OWNER, theirs.id);
    const staff = await createUser(Role.STAFF, mine.id);
    const denied = await staff.send('GET', '/activity');
    expect(denied.status).toBe(403);
    const id = String(denied.headers['x-error-id']);
    const lookup = '/activity/errors?errorId=' + id;
    expect((await owner.send('GET', lookup)).body).toMatchObject({
      entries: [{ id, statusCode: 403, storeId: mine.id }],
    });
    expect((await other.send('GET', lookup)).body).toEqual({ entries: [] });
    expect((await staff.send('GET', lookup)).status).toBe(403);
    expect(
      (await staff.send('PATCH', '/activity/' + id, { note: 'changed' }))
        .status,
    ).toBe(404);
    expect((await owner.send('GET', lookup)).body).toMatchObject({
      entries: [{ id, statusCode: 403 }],
    });
  });

  it('omits customer identity from staff CSV while retaining the authorized manager column', async () => {
    const staff = await createUser(Role.STAFF, mine.id);
    const manager = await createUser(Role.MANAGER, mine.id);
    const canary = 'PRIVATE-CUSTOMER-' + randomUUID();
    const date = new Date();
    const day = (delta: number) =>
      new Date(date.getTime() + delta * 86400000).toISOString().slice(0, 10);
    const url =
      '/sales-orders/report/stream?startDate=' + day(-1) + '&endDate=' + day(1);
    const customer = await prisma.customer.update({
      where: { id: mine.customer },
      data: { name: canary },
    });
    const order = await prisma.salesOrder.update({
      where: { id: mine.order },
      data: { customerId: customer.id },
    });
    try {
      const result = await staff.send('GET', url);
      expect(result.status).toBe(200);
      expect(result.text).toContain(order.orderNumber);
      expect(result.text).not.toContain(canary);
      expect(
        (await staff.send('GET', url + '&search=' + canary)).text,
      ).not.toContain(order.orderNumber);
      expect((await manager.send('GET', url)).text).toContain(canary);
    } finally {
      await prisma.salesOrder.update({
        where: { id: mine.order },
        data: { customerId: null },
      });
      await prisma.customer.update({
        where: { id: mine.customer },
        data: { name: 'Customer' },
      });
    }
  });

  it('opens records of your own store and refuses those of another', async () => {
    const [manager, newcomer, headOffice] = await Promise.all([
      createUser(Role.MANAGER, mine.id),
      createUser(Role.STAFF, null),
      createUser(Role.OWNER, null),
    ]);
    const statuses = async (user: typeof manager, paths: string[]) => {
      const results: [string, number][] = [];
      for (const path of paths) {
        results.push([path, (await user.send('GET', path)).status]);
      }
      return results;
    };
    const all = (paths: string[], status: number) =>
      paths.map((path) => [path, status]);

    expect(await statuses(manager, reads(mine))).toEqual(all(reads(mine), 200));
    expect(await statuses(manager, reads(theirs))).toEqual(
      all(reads(theirs), 403),
    );
    expect(await statuses(newcomer, reads(mine))).toEqual(
      all(reads(mine), 403),
    );
    expect(await statuses(headOffice, reads(theirs))).toEqual(
      all(reads(theirs), 200),
    );
    const missing = await manager.send('GET', `/customers/${randomUUID()}`);
    expect(missing.status).not.toBe(403);
  });

  it('refuses to change, or link to, records of another store', async () => {
    const owner = await createUser(Role.OWNER, mine.id);
    const line = { productId: mine.product, quantity: 1 };
    const requests: Array<[string, string, object?]> = [
      ['PATCH', `/sales-orders/${theirs.order}`, { status: 'CANCELLED' }],
      ['PATCH', `/sales-orders/${theirs.order}/draft-items`, { items: [] }],
      ['POST', `/sales-orders/${theirs.order}/refunds`, {}],
      ['DELETE', `/sales-orders/${theirs.order}`],
      ['PATCH', `/sales-orders/${mine.order}`, { customerId: theirs.customer }],
      [
        'POST',
        '/sales-order-items',
        { ...line, salesOrderId: theirs.order, unitPrice: 1 },
      ],
      ['DELETE', `/sales-order-items/${theirs.item}`],
      ['PATCH', `/customers/${theirs.customer}`, { name: 'Taken' }],
      ['POST', `/customers/${theirs.customer}/points`, { points: 5 }],
      ['DELETE', `/customers/${theirs.customer}`],
      ['PUT', `/customers/segments/${theirs.segment}`, { name: 'Taken' }],
      ['DELETE', `/customers/segments/${theirs.segment}`],
      ['PATCH', `/products/${theirs.product}`, { price: 1 }],
      ['PATCH', `/products/${mine.product}`, { categoryId: theirs.category }],
      [
        'PATCH',
        `/products/${mine.product}`,
        {
          bundleComponents: [
            { componentProductId: theirs.product, quantity: 1 },
          ],
        },
      ],
      ['DELETE', `/products/${theirs.product}`],
      ['PATCH', `/categories/${theirs.category}`, { name: 'Taken' }],
      ['PATCH', `/branches/${theirs.branch}`, { name: 'Taken' }],
      ['PATCH', `/branches/${mine.branch}`, { storeId: theirs.id }],
      ['PATCH', `/inventory-stock/${theirs.stock}`, { quantity: 9 }],
      [
        'POST',
        '/inventory-stock',
        { branchId: theirs.otherBranch, productId: theirs.product },
      ],
      [
        'PUT',
        '/inventory-stock/reorder-rules',
        { branchId: theirs.branch, productId: theirs.product },
      ],
      [
        'POST',
        '/stock-movements',
        { ...line, branchId: theirs.branch, type: 'PURCHASE' },
      ],
      ['POST', '/stock-counts', { branchId: theirs.branch }],
      ['PATCH', `/stock-counts/${theirs.count}/submit`, {}],
      ['PATCH', `/stock-counts/${theirs.count}/review`, {}],
      [
        'POST',
        '/stock-transfers',
        {
          sourceBranchId: theirs.branch,
          destinationBranchId: theirs.otherBranch,
        },
      ],
      ['PATCH', `/stock-transfers/${theirs.transfer}/approve`],
      ['PATCH', `/stock-transfers/${theirs.transfer}/receive`],
      ['PATCH', `/stock-transfers/${theirs.transfer}/cancel`],
      ['PATCH', `/suppliers/${theirs.supplier}`, { name: 'Taken' }],
      ['DELETE', `/suppliers/${theirs.supplier}`],
      ['POST', '/purchase-orders', { branchId: theirs.branch }],
      [
        'POST',
        '/purchase-orders/generate-low-stock',
        { branchId: theirs.branch },
      ],
      ['POST', `/purchase-orders/${theirs.purchase}/receipts`, {}],
      ['PATCH', `/purchase-orders/${theirs.purchase}/cancel`, {}],
      ['PATCH', `/products/${theirs.product}/restore`],
      ['PATCH', `/branches/${theirs.branch}/restore`],
      ['PATCH', `/suppliers/${theirs.supplier}/restore`],
      ['PATCH', `/cash-shifts/${theirs.shift}/review`, {}],
      ['DELETE', `/held-carts/${theirs.heldCart}`],
      ['POST', '/held-carts', { branchId: theirs.branch }],
      [
        'POST',
        '/held-carts',
        { branchId: mine.branch, form: { customerId: theirs.customer } },
      ],
    ];
    const replies: unknown[] = [];
    for (const [method, path, body] of requests) {
      const { status } = await owner.send(method, path, body);
      replies.push([method, path, status]);
    }
    expect(replies).toEqual(
      requests.map(([method, path]) => [method, path, 403]),
    );
  });

  it('scopes sales trends to one authorized store', async () => {
    const manager = await createUser(Role.MANAGER, mine.id);
    const owner = await createUser(Role.OWNER, null);
    const staff = await createUser(Role.STAFF, mine.id);
    const path =
      '/statistics/sales-trends?startDate=2025-01-01&endDate=2025-01-02';
    const day = '/statistics/refund-day?date=2025-01-01';
    expect((await manager.send('GET', day)).status).toBe(200);
    expect(
      (await manager.send('GET', day + '&storeId=' + theirs.id)).status,
    ).toBe(403);
    expect((await staff.send('GET', day)).status).toBe(403);
    expect((await owner.send('GET', day)).status).toBe(400);
    expect(
      (await manager.send('GET', '/statistics/refund-day?date=2025-02-30'))
        .status,
    ).toBe(400);
    const result = await manager.send('GET', path);
    expect(result.body).toMatchObject({ storeId: mine.id });
    expect(result.text).not.toContain(theirs.branch);
    expect(result.text).toContain(mine.branch);
    expect(
      (await manager.send('GET', path + '&storeId=' + theirs.id)).status,
    ).toBe(403);
    expect((await staff.send('GET', path)).status).toBe(403);
    expect((await owner.send('GET', path)).status).toBe(400);
    expect(
      (await owner.send('GET', path + '&storeId=' + theirs.id)).status,
    ).toBe(200);
    expect(
      (await owner.send('GET', path + '&storeId=' + randomUUID())).status,
    ).toBe(404);
  });

  it('adds up only the sales of your own store', async () => {
    const sale = (store: StoreRecords, totalAmount: number) =>
      prisma.salesOrder.create({
        data: {
          storeId: store.id,
          branchId: store.branch,
          orderNumber: randomUUID(),
          status: 'COMPLETED',
          totalAmount,
        },
      });
    await Promise.all([sale(mine, 10), sale(theirs, 1000)]);
    const [manager, headOffice] = await Promise.all([
      createUser(Role.MANAGER, mine.id),
      createUser(Role.OWNER, null),
    ]);

    const summary = await manager.send('GET', '/sales-orders/summary');
    expect(summary.body).toMatchObject({
      completedTotal: '10',
      completedCount: 1,
    });
    const items = await manager.send('GET', '/sales-order-items');
    expect(
      (items.body as Array<{ salesOrderId: string }>).map(
        ({ salesOrderId }) => salesOrderId,
      ),
    ).toEqual([mine.order]);

    // Completing a sale counts for its own store, and for all stores together.
    const today = async (user: typeof manager) => {
      const response = await user.send('GET', '/statistics?period=week');
      const { series } = response.body as {
        series: Array<{ date: string; orderCount: number }>;
      };
      // Days are counted in the time zone of the store.
      const date = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Bangkok',
      }).format();
      return series.find((day) => day.date === date)?.orderCount ?? 0;
    };
    const before = await today(headOffice);
    for (const store of [mine, theirs]) {
      const done = await headOffice.send('POST', '/sales-orders', {
        storeId: store.id,
        branchId: store.branch,
        orderNumber: randomUUID(),
        status: 'DRAFT',
        items: [{ productId: store.product, quantity: 1, unitPrice: 5 }],
      });
      expect(done.status).toBe(201);
      await prisma.inventoryStock.update({
        where: { id: store.stock },
        data: { quantity: 5 },
      });
      const { id } = done.body as { id: string };
      const approved = await headOffice.send('PATCH', `/sales-orders/${id}`, {
        status: 'COMPLETED',
      });
      expect(approved.status).toBe(200);
    }
    expect(await today(manager)).toBe(1);
    expect(await today(headOffice)).toBe(before + 2);
  });

  it("keeps one store's owner away from the users of other stores", async () => {
    const [owner, headOffice, colleague, outsider, newcomer] =
      await Promise.all([
        createUser(Role.OWNER, mine.id),
        createUser(Role.OWNER, null),
        createUser(Role.STAFF, mine.id),
        createUser(Role.STAFF, theirs.id),
        createUser(Role.STAFF, null),
      ]);
    const update = async (id: string, body: object) =>
      (await owner.send('PATCH', `/users/${id}`, body)).status;

    const response = await owner.send('GET', '/users?limit=100');
    const listed = (response.body as Array<{ id: string }>).map(({ id }) => id);
    expect(listed).toEqual(expect.arrayContaining([colleague.id, newcomer.id]));
    expect(listed).not.toContain(outsider.id);
    expect(listed).not.toContain(headOffice.id);

    expect(await update(colleague.id, { name: 'Colleague' })).toBe(200);
    expect(await update(outsider.id, { password: 'taken-over-1' })).toBe(403);
    expect(await update(headOffice.id, { password: 'taken-over-1' })).toBe(403);
    expect(await update(colleague.id, { storeId: theirs.id })).toBe(403);
    expect(await update(newcomer.id, { storeId: mine.id })).toBe(200);

    // Neither route may make an owner of every store.
    expect(await update(owner.id, { storeId: null })).toBe(200);
    const created = await owner.send('POST', '/users', {
      email: `${randomUUID()}@storepilot.test`,
      password: 'password-1',
      role: Role.OWNER,
    });
    const { id } = created.body as { id: string };
    userIds.push(id);
    const owners = await prisma.user.findMany({
      where: { id: { in: [owner.id, id] } },
      select: { storeId: true },
    });
    expect(owners).toEqual([{ storeId: mine.id }, { storeId: mine.id }]);
  });
});
