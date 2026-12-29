jest.mock('../../prisma/prisma.service', () => ({ PrismaService: class {} }));
import { Decimal } from '@prisma/client/runtime/client';
import { CrmService } from './crm.service';
import { CrmController } from './crm.controller';
import type { PrismaService } from '../../prisma/prisma.service';
const actor = {
  userId: 'manager',
  email: 'm@example.org',
  role: 'MANAGER',
  storeId: 's',
};
const contact = { storeId: 's', customerId: 'a' };
function fixture() {
  const db = {
    $transaction: (run: (tx: unknown) => Promise<unknown>) => run(db),
    $queryRaw: jest.fn(),
    customer: {
      findFirst: jest
        .fn()
        .mockResolvedValue({ store: { pointValue: new Decimal(1) } }),
      findFirstOrThrow: jest.fn().mockResolvedValue({ marketingOptIn: true }),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    customerPointEntry: {
      groupBy: jest.fn().mockResolvedValue([
        {
          type: 'EARN',
          _sum: { points: 12 },
          _max: { createdAt: new Date(0) },
        },
        {
          type: 'REDEEM',
          _sum: { points: -2 },
          _max: { createdAt: new Date(1) },
        },
      ]),
      create: jest.fn(),
    },
    promoCode: {
      findMany: jest.fn().mockResolvedValue([]),
      createMany: jest.fn(),
    },
    crmCampaign: {
      findUnique: jest.fn(),
      create: jest.fn(),
      findMany: jest.fn(),
    },
    crmMember: {
      findMany: jest.fn().mockResolvedValue([{ promoId: 'p' }]),
      createMany: jest.fn(),
    },
  };
  return {
    db,
    c: new CrmController(new CrmService(db as unknown as PrismaService)),
  };
}
it('returns only distinct positive-lift offers, scopes consent and checks the expected balance', async () => {
  const { db, c } = fixture();
  const spend = [{ net: '5000' }],
    pair = {
      anchor: 'a',
      sku: 'b',
      base: 4,
      baskets: 20,
      other: 3,
      together: 2,
    };
  db.$queryRaw
    .mockResolvedValueOnce(spend)
    .mockResolvedValueOnce([pair, pair, { ...pair, sku: 'c', other: 16 }])
    .mockResolvedValueOnce([]);
  expect(await c.benefits(contact, actor)).toMatchObject({
    tier: 'GOLD',
    complements: [{ sku: 'b' }],
    balance: 10,
  });
  await c.consent({ ...contact, enabled: false }, actor);
  db.customer.updateMany.mockResolvedValue({ count: 0 });
  await expect(
    c.consent({ ...contact, enabled: true }, actor),
  ).rejects.toThrow();
  db.$queryRaw.mockResolvedValue(spend);
  await expect(c.expire({ ...contact, expected: 11 }, actor)).rejects.toThrow();
  await c.expire({ ...contact, expected: 10 }, actor);
  expect(db.customerPointEntry.create).toHaveBeenCalledTimes(1);
});
it('keeps preview read-only, rejects stale terms and freezes the assignment once', async () => {
  const { db, c } = fixture();
  const q = {
    storeId: 's',
    name: 'Tea',
    segment: 'ALL' as const,
    discount: 3,
    cost: 1,
    budget: 4,
    startsAt: '2099-01-01T00:00Z',
    endsAt: '2099-01-02T00:00Z',
  };
  db.$queryRaw.mockResolvedValue([{ id: 'a' }, { id: 'b' }]);
  const { quote } = await c.preview(q, actor);
  expect(db.crmMember.createMany).not.toHaveBeenCalled();
  await expect(c.campaign({ ...q, quote, cost: 0 }, actor)).rejects.toThrow();
  await c.campaign({ ...q, quote }, actor);
  db.crmCampaign.findUnique.mockResolvedValue({ id: quote });
  await c.campaign({ ...q, quote }, actor);
  expect(db.crmMember.createMany).toHaveBeenCalledTimes(1);
  expect(db.promoCode.createMany).toHaveBeenCalledTimes(1);
});
it('reports one pair of arms and an empty next page', async () => {
  const { db, c } = fixture();
  const arm = {
    id: 'x',
    buyers: 1,
    members: 2,
    revenue: '10',
    profit: '7',
    discount: '1',
  };
  db.crmCampaign.findMany
    .mockResolvedValueOnce([{ id: 'x', cost: 1 }])
    .mockResolvedValue([]);
  db.$queryRaw.mockResolvedValue([
    { ...arm, treated: true },
    { ...arm, treated: false },
  ]);
  expect((await c.campaigns({}, actor)).items[0].metrics?.spend).toBe('2.00');
  expect((await c.campaigns({ page: 2 }, actor)).items).toHaveLength(0);
});
