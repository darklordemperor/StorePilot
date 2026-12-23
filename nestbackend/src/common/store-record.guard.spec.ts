import type { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Role } from '../generated/prisma/enums';
import type { PrismaService } from '../prisma/prisma.service';
import {
  StoreRecordBody,
  StoreRecordGuard,
  StoreRecordId,
} from './store-record.guard';

jest.mock('../prisma/prisma.service', () => ({
  PrismaService: class PrismaService {},
}));

@StoreRecordId('salesOrder')
class Orders {
  read() {}

  @StoreRecordBody({ 'lines.productId': 'product' })
  write() {}
}

describe('StoreRecordGuard', () => {
  const salesOrder = { findUnique: jest.fn() };
  const product = { findUnique: jest.fn() };
  const guard = new StoreRecordGuard(new Reflector(), {
    salesOrder,
    product,
  } as unknown as PrismaService);
  const staff = { role: Role.STAFF, storeId: 'store-1', branchId: 'branch-1' };

  const check = (request: object, handler: 'read' | 'write' = 'read') =>
    guard.canActivate({
      getHandler: () => Reflect.get(Orders.prototype, handler) as unknown,
      getClass: () => Orders,
      switchToHttp: () => ({
        getRequest: () => ({ user: staff, params: {}, ...request }),
      }),
    } as unknown as ExecutionContext);

  beforeEach(() => {
    jest.resetAllMocks();
    salesOrder.findUnique.mockResolvedValue({ storeId: 'store-1' });
  });
  afterEach(() => {
    delete process.env.ENFORCE_STAFF_BRANCH_ISOLATION;
  });

  it('checks every id in a list, and ignores values that are not ids', async () => {
    product.findUnique.mockImplementation(
      ({ where }: { where: { id: string } }) =>
        Promise.resolve({
          storeId: where.id === 'theirs' ? 'store-2' : 'store-1',
        }),
    );
    const lines = (...ids: unknown[]) => ({
      body: { lines: ids.map((productId) => ({ productId })) },
    });
    await expect(check(lines('mine', 'mine'), 'write')).resolves.toBe(true);
    expect(product.findUnique).toHaveBeenCalledTimes(1);
    await expect(check(lines('mine', 'theirs'), 'write')).rejects.toThrow(
      'You do not have access to this store record',
    );
    await expect(check(lines({ not: 1 }, null), 'write')).resolves.toBe(true);
    await expect(check({ body: 'text' }, 'write')).resolves.toBe(true);
  });

  it('lets the route answer for ids that do not exist', async () => {
    salesOrder.findUnique.mockResolvedValue(null);
    await expect(check({ params: { id: 'missing' } })).resolves.toBe(true);
  });

  it('keeps staff to their branch when that is switched on', async () => {
    salesOrder.findUnique.mockResolvedValue({
      storeId: 'store-1',
      branchId: 'branch-2',
    });
    const order = { params: { id: 'order-1' } };
    await expect(check(order)).resolves.toBe(true);
    process.env.ENFORCE_STAFF_BRANCH_ISOLATION = 'true';
    await expect(check(order)).rejects.toThrow('restricted to their assigned');
  });

  it('does not look anything up for an owner of every store', async () => {
    const user = { role: Role.OWNER, storeId: null };
    await expect(check({ user, params: { id: 'order-1' } })).resolves.toBe(
      true,
    );
    expect(salesOrder.findUnique).not.toHaveBeenCalled();
  });
});
