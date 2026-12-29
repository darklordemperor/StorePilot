jest.mock('../../prisma/prisma.service', () => ({ PrismaService: class {} }));

import { Decimal } from '@prisma/client/runtime/client';
import { CrmController } from './crm.controller';
import { CrmService } from './crm.service';
import type { PrismaService } from '../../prisma/prisma.service';

const actor = {
  userId: 'user',
  email: 'test@example.org',
  role: 'MANAGER',
  storeId: 'shop',
};
function fixture() {
  const now = new Date();
  const order = {
    status: 'COMPLETED',
    orderNumber: 'O',
    completedAt: now,
    totalAmount: new Decimal(120),
    refundedAmount: new Decimal(20),
    taxAmount: new Decimal(0),
    items: [],
  };
  const buyer = { id: 'buyer', name: 'Jo' };
  const save = jest.fn().mockResolvedValue({ count: 1 });
  const db = {
    $transaction: (read: (tx: unknown) => Promise<unknown>) => read(db),
    $queryRaw: jest.fn().mockResolvedValue([{ ...buyer, totalAmount: null }]),
    customer: { findFirst: jest.fn().mockResolvedValue(buyer) },
    salesOrder: { findMany: jest.fn().mockResolvedValue([order]) },
    salesRefund: {
      findMany: jest
        .fn()
        .mockResolvedValue([
          { salesOrder: order, amount: new Decimal(20), createdAt: now },
        ]),
    },
    customerPointEntry: {
      findMany: jest
        .fn()
        .mockResolvedValue([{ type: 'EARN', points: 2, createdAt: now }]),
      aggregate: jest.fn().mockResolvedValue({ _sum: { points: 2 } }),
    },
    customerSegmentSnapshot: {
      findMany: jest.fn().mockResolvedValue([]),
      createMany: save,
    },
  };
  return {
    controller: new CrmController(
      new CrmService(db as unknown as PrismaService),
    ),
    db,
    save,
  };
}
it('merges timeline events and enforces the customer store on profile reads', async () => {
  const { controller, db } = fixture();
  const result = await controller.detail({ customerId: 'buyer' }, actor);
  expect(result.events.map((e) => e.value)).toEqual(['120.00', '20.00', '2']);
  expect(result.points).toBe(2);
  db.customer.findFirst.mockResolvedValue(null);
  await expect(
    controller.detail({ customerId: 'other' }, actor),
  ).rejects.toThrow('Customer not found');
});
it('recomputes the membership before writing snapshots with the applied thresholds', async () => {
  const { controller, save } = fixture();
  await controller.save({ frequency: 5 }, actor);
  expect(save).toHaveBeenCalledWith({
    data: [
      expect.objectContaining({
        customerId: 'buyer',
        policy: '14/28/5/100',
        path: ['NONE', 'NONE', 'NONE'],
      }),
    ],
    skipDuplicates: true,
  });
  expect(() => controller.report({ idle: 29 }, actor)).toThrow('Invalid');
  expect(() =>
    controller.report({}, { ...actor, role: 'OWNER', storeId: null }),
  ).toThrow('Select a store');
});

it('counts distinct buyers, including empty histories, when advancing the batch cursor', async () => {
  const { controller, db } = fixture();
  const rows = Array.from({ length: 501 }, (_, i) => ({
    id: 'buyer-' + (1000 + i),
    name: 'Jo',
    totalAmount: null,
  }));
  const sale = {
    ...rows[0],
    totalAmount: '80',
    age: 1,
    taxAmount: '0',
    cost: '20',
    cancelled: null,
    refund: '0',
    reversals: [],
  };
  db.$queryRaw
    .mockResolvedValueOnce([sale, { ...sale, age: 2 }, ...rows.slice(1, 500)])
    .mockResolvedValueOnce(rows.slice(500));
  const report = await controller.report({ frequency: 2 }, actor);
  expect(db.$queryRaw).toHaveBeenCalledTimes(2);
  expect(db.$queryRaw.mock.calls[1]).toContain('buyer-1499');
  expect(report.count).toBe(501);
  expect(report.items).toHaveLength(20);
  expect(report.items[0]).toMatchObject({
    id: 'buyer-1000',
    path: ['NONE', 'NONE', 'CHAMPION'],
  });
  expect(report.items[1].path).toEqual(['NONE', 'NONE', 'NONE']);
});
