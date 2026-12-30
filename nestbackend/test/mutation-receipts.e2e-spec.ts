import {
  mutations,
  type MutationContext,
} from '../src/common/mutation-context';
import { mutation, receiptScope } from '../src/common/mutation-receipt';
import * as validatorPackage from 'class-validator';
import * as transformerPackage from 'class-transformer';
import { Client } from 'pg';
import { randomUUID } from 'node:crypto';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import * as bcrypt from 'bcryptjs';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { ApiExceptionFilter } from '../src/common/filters/api-exception.filter';
import { PrismaService } from '../src/prisma/prisma.service';

const url = process.env.STOREPILOT_TEST_DATABASE_URL;
const describeDb = url ? describe : describe.skip;
describeDb('Shared mutation receipts', () => {
  const apps: INestApplication<App>[] = [];
  const stores: string[] = [];
  let db: PrismaService;
  async function boot() {
    const module = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    const app = module.createNestApplication<INestApplication<App>>({
      logger: false,
    });
    app.setGlobalPrefix('api');
    app.useGlobalPipes(
      new ValidationPipe({
        validatorPackage,
        transformerPackage,
        whitelist: true,
        transform: true,
      }),
    );
    app.useGlobalFilters(new ApiExceptionFilter());
    // Supertest closes a temporary listener when its first request finishes.
    // Keep both loopback listeners alive until all 100 requests have settled.
    await app.listen(0, '127.0.0.1');
    apps.push(app);
    return app;
  }
  beforeAll(async () => {
    if (!url || !new URL(url).pathname.endsWith('_test'))
      throw Error('Disposable DB required');
    Object.assign(process.env, {
      DATABASE_URL: url,
      JWT_KEYS: '',
      JWT_SECRET: randomUUID(),
      THROTTLE_DISABLED: 'true',
      JOB_PROCESSING_ENABLED: 'false',
    });
    db = (await boot()).get(PrismaService);
    await boot();
  }, 30000);
  afterAll(async () => {
    if (db)
      for (const storeId of stores) {
        const scope = { branch: { storeId } };
        await db.stockMovement.deleteMany({ where: scope });
        await db.stockTransfer.deleteMany({
          where: { sourceBranch: { storeId } },
        });
        await db.cashShift.deleteMany({ where: scope });
        await db.salesRefund.deleteMany({ where: scope });
        await db.salesOrder.deleteMany({ where: { storeId } });
        await db.purchaseOrder.deleteMany({ where: scope });
        await db.inventoryStock.deleteMany({ where: scope });
        await db.crmCampaign.deleteMany({ where: { storeId } });
        await db.giftCardTransaction.deleteMany({
          where: { giftCard: { storeId } },
        });
        await db.giftCard.deleteMany({ where: { storeId } });
        await db.activityEvent.deleteMany({ where: { storeId } });
        await db.user.deleteMany({ where: { storeId } });
        await db.store.delete({ where: { id: storeId } });
      }
    for (const app of apps) await app.close();
  });
  async function identity(storeId: string) {
    const email = randomUUID() + '@storepilot.local',
      password = randomUUID();
    const user = await db.user.create({
      data: {
        storeId,
        email,
        passwordHash: await bcrypt.hash(password, 4),
        role: 'MANAGER',
      },
    });
    const login = await request(apps[0].getHttpServer())
      .post('/api/auth/login')
      .send({ email, password })
      .expect(201);
    return {
      id: user.id,
      token: (login.body as { accessToken: string }).accessToken,
    };
  }
  async function shop() {
    const store = await db.store.create({
      data: { name: 'Replay ' + randomUUID() },
    });
    stores.push(store.id);
    const card = await db.giftCard.create({
      data: {
        storeId: store.id,
        initialBalance: 10,
        balance: 10,
        code: randomUUID(),
      },
    });
    return { card, actor: await identity(store.id) };
  }
  it('commits once for 100 requests across instances and replays after restart', async () => {
    const { card, actor } = await shop();
    const key = randomUUID();
    const send = (
      index: number,
      amount = 5,
      token = actor.token,
      id = card.id,
    ) =>
      request(apps[index].getHttpServer())
        .post('/api/gift-cards/' + id + '/top-up')
        .set('Authorization', 'Bearer ' + token)
        .set('Idempotency-Key', key)
        .send({ amount });
    const responses = await Promise.all(
      Array.from({ length: 100 }, (_, i) => send(i % 2)),
    );
    expect(
      responses.filter((r) => r.status !== 201).map((r) => r.status),
    ).toEqual([]);
    expect(
      await db.giftCardTransaction.count({ where: { giftCardId: card.id } }),
    ).toBe(1);
    for (const r of responses) expect(r.body).toEqual(responses[0].body);
    await send(0, 6).expect(409);
    const second = await identity(card.storeId);
    await send(1, 5, second.token).expect(201);
    expect(
      Number(
        (await db.giftCard.findUniqueOrThrow({ where: { id: card.id } }))
          .balance,
      ),
    ).toBe(20);
    const other = await shop();
    await send(1, 5, other.actor.token).expect(403);
    await send(0, 5, other.actor.token, other.card.id).expect(201);
    for (const app of apps) await app.close();
    apps.length = 0;
    db = (await boot()).get(PrismaService);
    await boot();
    expect((await send(1).expect(201)).body).toEqual(responses[0].body);
    await db.user.update({ where: { id: actor.id }, data: { role: 'STAFF' } });
    await send(0).expect(403);
  }, 60000);
  it('rolls back abandoned work, enforces expiry and removes expired receipts', async () => {
    const { card, actor } = await shop();
    const key = randomUUID();
    const state: MutationContext = {
      actor: {
        userId: actor.id,
        storeId: card.storeId,
        role: 'MANAGER',
        email: 'test@storepilot.local',
      },
      operation: 'card.topUp',
      id: card.id,
      key,
      body: { amount: 5 },
      replay: false,
    };
    const scope = receiptScope(card.storeId, state);
    await expect(
      mutations.run(state, () =>
        mutation(db, async (tx) => {
          await tx.giftCard.update({
            where: { id: card.id },
            data: { balance: { increment: 5 } },
          });
          throw new Error('abort before commit');
        }),
      ),
    ).rejects.toThrow('abort before commit');
    expect(
      await db.mutationReceipt.findUnique({ where: { scope } }),
    ).toBeNull();
    const send = (k: string) =>
      request(apps[1].getHttpServer())
        .post('/api/gift-cards/' + card.id + '/top-up')
        .auth(actor.token, { type: 'bearer' })
        .set('Idempotency-Key', k)
        .send(state.body);
    // A disconnected writer cannot strand a lock or a half-posted balance.
    const client = new Client({ connectionString: url });
    await client.connect();
    try {
      await client.query('BEGIN');
      await client.query(
        'SELECT pg_advisory_xact_lock(hashtextextended($1,0))',
        [scope],
      );
      await client.query(
        'UPDATE "GiftCard" SET balance=balance+5 WHERE id=$1',
        [card.id],
      );
    } finally {
      await client.end();
    }
    await send('invalid key').expect(400);
    await send(key).expect(201);
    const receipt = await db.mutationReceipt.findUniqueOrThrow({
      where: { scope },
    });
    const stored = JSON.stringify(receipt);
    for (const value of [key, actor.token, card.code, actor.id, card.storeId])
      expect(stored).not.toContain(value);
    expect(
      Number(
        (await db.giftCard.findUniqueOrThrow({ where: { id: card.id } }))
          .balance,
      ),
    ).toBe(15);
    const oldSecret = process.env.JWT_SECRET!;
    try {
      process.env.JWT_KEYS = 'next:' + randomUUID();
      await send(key).expect(201);
      delete process.env.JWT_SECRET;
      await send(key).expect(503);
    } finally {
      process.env.JWT_KEYS = '';
      process.env.JWT_SECRET = oldSecret;
    }
    expect(
      await db.giftCardTransaction.count({ where: { giftCardId: card.id } }),
    ).toBe(1);
    const expire = () =>
      db.mutationReceipt.update({
        where: { scope },
        data: { expiresAt: new Date(0) },
      });
    await expire();
    await send(key).expect(201);
    expect(
      Number(
        (await db.giftCard.findUniqueOrThrow({ where: { id: card.id } }))
          .balance,
      ),
    ).toBe(20);
    await expire();
    await send(randomUUID()).expect(201);
    expect(
      await db.mutationReceipt.findUnique({ where: { scope } }),
    ).toBeNull();
  });

  it('replays 100 identical requests per operation with one shared key', async () => {
    const { card, actor } = await shop();
    const { storeId } = card;
    const key = randomUUID();
    const call = (index: number, path: string, body: object, patch = false) => {
      const http = request(apps[index].getHttpServer());
      const route = '/api/' + path;
      return (patch ? http.patch(route) : http.post(route))
        .auth(actor.token, { type: 'bearer' })
        .set('Idempotency-Key', key)
        .send(body);
    };
    async function wave(path: string, body: object, patch = false) {
      const results = await Promise.all(
        Array.from({ length: 100 }, (_, i) => call(i % 2, path, body, patch)),
      );
      for (const r of results) {
        if (r.status !== (patch ? 200 : 201))
          throw Error(path + ' ' + r.status + ' ' + r.text.slice(0, 220));
        expect(r.body).toEqual(results[0].body);
      }
      return results[0].body as { id: string; items: { id: string }[] };
    }
    const code = randomUUID().toUpperCase();
    const issued = await wave('gift-cards', {
      storeId,
      code,
      initialBalance: 50,
    });
    await wave('gift-cards/redeem', { storeId, code, amount: 5 });
    await wave('gift-cards/' + issued.id + '/adjust', { amount: 2 });
    await wave(
      'gift-cards/' + issued.id + '/status',
      { isActive: false },
      true,
    );
    expect(
      await db.giftCardTransaction.count({ where: { giftCardId: issued.id } }),
    ).toBe(3);
    const makeCustomer = () =>
      db.customer.create({
        data: { name: randomUUID(), storeId, marketingOptIn: true },
      });
    const buyer = await makeCustomer();
    const old = await makeCustomer();
    await wave('customers/' + buyer.id + '/points', { points: 20 });
    await db.customerPointEntry.create({
      data: {
        customerId: old.id,
        type: 'EARN',
        points: 10,
        createdAt: new Date(0),
      },
    });
    await wave('crm/expire', { storeId, customerId: old.id, expected: 10 });
    const campaign = {
      storeId,
      name: 'Test',
      segment: 'ALL',
      startsAt: new Date(Date.now() + 86400000).toISOString(),
      endsAt: new Date(Date.now() + 172800000).toISOString(),
      budget: 100,
      cost: 1,
      discount: 5,
    };
    const preview = await call(0, 'crm/preview', campaign).expect(201);
    await wave('crm/campaigns', {
      ...campaign,
      quote: (preview.body as { quote: string }).quote,
    });
    const branch = () =>
      db.branch.create({
        data: { name: randomUUID(), code: randomUUID().slice(0, 8), storeId },
      });
    const { id: branchId } = await branch();
    const destination = await branch();
    const { id: productId } = await db.product.create({
      data: { storeId, name: 'Item', sku: randomUUID(), price: 10 },
    });
    const supplier = await db.supplier.create({
      data: { storeId, name: 'Supplier' },
    });
    const po = await call(0, 'purchase-orders', {
      supplierId: supplier.id,
      branchId,
      orderNumber: randomUUID(),
      items: [{ productId, quantity: 10, unitCost: 3 }],
    }).expect(201);
    await wave(
      'purchase-orders/' + (po.body as { id: string }).id + '/receipts',
      { receiptId: randomUUID(), items: [{ productId, quantity: 10 }] },
    );
    const transfer = {
      sourceBranchId: branchId,
      destinationBranchId: destination.id,
      productId,
      quantity: 1,
    };
    const move = await wave('stock-transfers', transfer);
    await wave('stock-transfers/' + move.id + '/approve', {}, true);
    await wave('stock-transfers/' + move.id + '/receive', {}, true);
    const cancel = await request(apps[0].getHttpServer())
      .post('/api/stock-transfers')
      .auth(actor.token, { type: 'bearer' })
      .send(transfer)
      .expect(201);
    await wave(
      'stock-transfers/' + (cancel.body as { id: string }).id + '/cancel',
      {},
      true,
    );
    const opened = await call(0, 'cash-shifts/open', {
      branchId,
      openingFloat: 0,
    }).expect(201);
    const checkout = {
      storeId,
      branchId,
      orderNumber: randomUUID(),
      items: [{ productId, quantity: 1 }],
    };
    const order = await wave('sales-orders', checkout);
    const legacy = {
      ...checkout,
      idempotencyKey: randomUUID(),
      orderNumber: randomUUID(),
    };
    const legacySale = (token: string) =>
      request(apps[0].getHttpServer())
        .post('/api/sales-orders')
        .auth(token, { type: 'bearer' })
        .send(legacy);
    await legacySale(actor.token).expect(201);
    const colleague = await identity(storeId);
    await legacySale(colleague.token).expect(409);
    await wave('sales-orders/' + order.id + '/refunds', {
      refundId: randomUUID(),
      items: [{ salesOrderItemId: order.items[0].id, quantity: 1 }],
    });
    await wave(
      'cash-shifts/' + (opened.body as { id: string }).id + '/close',
      { countedCash: 10 },
      true,
    );
    expect(
      (
        await call(1, 'sales-orders', {
          ...checkout,
          items: [{ quantity: 1, productId }],
        }).expect(201)
      ).body,
    ).toEqual(order);
    expect(await db.salesOrder.count({ where: { storeId } })).toBe(2);
    expect(await db.salesRefund.count({ where: { branchId } })).toBe(1);
    expect(await db.stockMovement.count({ where: { productId } })).toBe(6);
    expect(
      await db.customerPointEntry.count({ where: { customerId: buyer.id } }),
    ).toBe(1);
    expect(await db.crmCampaign.count({ where: { storeId } })).toBe(1);
  }, 180000);
});
