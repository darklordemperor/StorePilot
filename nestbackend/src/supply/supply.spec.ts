jest.mock('../prisma/prisma.service', () => ({ PrismaService: class {} }));
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { Decimal } from '@prisma/client/runtime/client';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { SupplyController } from './supply.controller';
import { SupplyService } from './supply.service';
import { PlanQuery } from './plan.dto';
import type { Level } from './health';
import { lot, plan } from './planning';
import { period } from './health';
import { leadProfile } from './lead';

const row: Level = {
  branchId: 'b',
  productId: 'p',
  sku: 'test',
  minimum: 4,
  target: 10,
  age: 60,
  quantity: 1,
  ledger: 1,
  changes: null,
  sales: null,
  today: 0,
  cost: '3',
  supplierId: 'v',
  value: '0',
};
const vendor = {
  id: 'v',
  name: 'Shop',
  lead: 5,
  history: [],
  packSize: 4,
  minimumOrderUnits: 12,
};
const query = { branchId: 'b' };
const manager = {
  userId: 'm',
  role: 'MANAGER',
  email: 'm@local',
  storeId: 's',
};
function setup() {
  const tx = {
    $queryRaw: jest.fn().mockResolvedValue([]),
    store: { findUnique: jest.fn().mockResolvedValue({ timezone: 'UTC' }) },
    supplyApproval: { findUnique: jest.fn(), create: jest.fn() },
    purchaseOrder: {
      create: jest.fn().mockResolvedValue({ id: 'po', orderNumber: 'n' }),
    },
    stockTransfer: { create: jest.fn().mockResolvedValue({ id: 't' }) },
    activityEvent: { create: jest.fn() },
  };
  const db = { $transaction: (fn: (t: typeof tx) => unknown) => fn(tx) };
  const api = new SupplyController(new SupplyService(db as never));
  function feed(confirm = false) {
    if (confirm) tx.$queryRaw.mockResolvedValueOnce([]);
    tx.$queryRaw.mockResolvedValueOnce([{ id: 'b' }, { id: 'a' }]);
    if (confirm)
      for (let i = 0; i < 3; i++) tx.$queryRaw.mockResolvedValueOnce([]);
    tx.$queryRaw
      .mockResolvedValueOnce([
        row,
        { ...row, branchId: 'a', quantity: 12, ledger: 12 },
      ])
      .mockResolvedValueOnce([vendor])
      .mockResolvedValueOnce([
        {
          branchId: 'b',
          productId: 'p',
          ordered: 1,
          inbound: 0,
          outbound: 0,
          late: 1,
          eta: null,
        },
      ]);
  }
  return { api, tx, feed };
}
it('normalizes numeric options and rejects invalid service levels and branch scopes', async () => {
  const dto = plainToInstance(PlanQuery, {
    days: '90',
    serviceLevel: '97',
    annualCarryPct: '10',
    orderCost: '3',
    transferDays: '1',
    transferUnitCost: '1',
    budget: '999',
  });
  expect(
    validateSync(dto)
      .map((x) => x.property)
      .sort(),
  ).toEqual(['branchId', 'serviceLevel']);
  const { api } = setup();
  expect(() => api.preview({ ...query, storeId: 'z' }, manager)).toThrow(
    ForbiddenException,
  );
  expect(() => api.preview({ ...query, sourceBranchId: 'b' }, manager)).toThrow(
    BadRequestException,
  );
  await expect(api.preview(query, manager)).rejects.toThrow(NotFoundException);
});
it('reviews a joint purchase and transfer, rejects stale input and replays the stored result', async () => {
  const { api, tx, feed } = setup();
  const input = { ...query, sourceBranchId: 'a' };
  feed();
  const preview = await api.preview(input, manager);
  expect(preview).toMatchObject({
    total: '36.00',
    orders: [{ total: '36.00' }],
    transfers: [{ quantity: 2, reserveFloor: 10 }],
    items: [{ atRisk: true }],
  });
  const confirm = { quote: preview.quote, requestId: 'ABC', confirmed: true };
  feed(true);
  await expect(
    api.confirm(input, { ...confirm, quote: 'bad' }, manager),
  ).rejects.toThrow(ConflictException);
  feed(true);
  const saved = await api.confirm(input, confirm, manager);
  expect(saved).toEqual({ orderIds: ['po'], transferId: 't', total: '36.00' });
  const data = (
    tx.supplyApproval.create.mock.calls[0] as [{ data: unknown }]
  )[0].data;
  tx.supplyApproval.findUnique.mockResolvedValue(data);
  await expect(api.confirm(input, confirm, manager)).resolves.toEqual(saved);
  await expect(
    api.confirm(input, { ...confirm, quote: 'changed' }, manager),
  ).rejects.toThrow(ConflictException);
  expect(tx.purchaseOrder.create).toHaveBeenCalledTimes(1);
});
it('rounds economic quantities to packs and keeps the full order below budget', () => {
  const supplier = leadProfile(vendor);
  expect(lot(2, 1, new Decimal(10), 10, 20, supplier)).toEqual({
    eoq: 61,
    quantity: 64,
  });
  expect(lot(2, 1, new Decimal(0), 10, 20, supplier).quantity).toBe(0);
  const inputs = {
    window: period(new Date('2026-02-01'), 'UTC', 30),
    sources: new Map([['v', supplier]]),
    flows: new Map(),
    rows: [
      row,
      { ...row, productId: 'x' },
      { ...row, productId: 'y', ledger: 5 },
    ],
  };
  expect(plan({ ...inputs, query })).toMatchObject({
    total: '72.00',
    orders: [{ total: '72.00' }],
  });
  expect(plan({ ...inputs, query: { ...query, budget: 36 } })).toMatchObject({
    total: '36.00',
    items: [{ issue: null }, { issue: 'BUDGET' }, { issue: 'LEDGER_MISMATCH' }],
  });
  expect(
    plan({ ...inputs, query: { ...query, limit: 1, page: 2 } }).items[0]
      .productId,
  ).toBe('x');
});
