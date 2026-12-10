jest.mock('../prisma/prisma.service', () => ({
  PrismaService: class PrismaService {},
}));

import { BadRequestException, NotFoundException } from '@nestjs/common';
import { ExpenseCategory, Role } from '../generated/prisma/enums';
import { ExpensesService } from './expenses.service';

describe('ExpensesService', () => {
  const manager = {
    userId: 'u-1',
    email: 'mgr@storepilot.local',
    role: Role.MANAGER,
    storeId: 's-1',
  };

  function makeService() {
    const prisma = {
      expense: {
        findMany: jest.fn(),
        findUnique: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
        delete: jest.fn(),
      },
      branch: {
        findUnique: jest.fn(),
      },
      activityEvent: {
        create: jest.fn(),
      },
    };
    return { service: new ExpensesService(prisma as never), prisma };
  }

  it('lists, creates, updates, and removes expenses with branch/store checks', async () => {
    const { service, prisma } = makeService();
    prisma.expense.findMany.mockResolvedValue([{ id: 'exp-1' }]);
    expect(await service.findAll({}, manager)).toEqual([{ id: 'exp-1' }]);

    await expect(
      service.create(
        {
          storeId: 's-1',
          category: ExpenseCategory.RENT,
          amount: 500,
          description: '   ',
        },
        manager,
      ),
    ).rejects.toThrow(BadRequestException);

    prisma.branch.findUnique.mockResolvedValueOnce({ storeId: 'other-store' });
    await expect(
      service.create(
        {
          storeId: 's-1',
          branchId: 'b-other',
          category: ExpenseCategory.RENT,
          amount: 500,
          description: 'Lease',
        },
        manager,
      ),
    ).rejects.toThrow(BadRequestException);

    prisma.branch.findUnique.mockResolvedValueOnce({ storeId: 's-1' });
    prisma.expense.create.mockResolvedValueOnce({ id: 'exp-1' });
    await expect(
      service.create(
        {
          storeId: 's-1',
          branchId: 'b-1',
          category: ExpenseCategory.RENT,
          amount: 500,
          description: 'Lease',
        },
        manager,
      ),
    ).resolves.toEqual({ id: 'exp-1' });

    prisma.expense.findUnique.mockResolvedValueOnce(null);
    await expect(service.update('missing', {}, manager)).rejects.toThrow(
      NotFoundException,
    );

    prisma.expense.findUnique.mockResolvedValueOnce({
      id: 'exp-1',
      storeId: 's-1',
    });
    prisma.expense.update.mockResolvedValueOnce({ id: 'exp-1', amount: '600' });
    await expect(
      service.update('exp-1', { amount: 600, description: 'Updated' }, manager),
    ).resolves.toEqual({ id: 'exp-1', amount: '600' });

    prisma.expense.findUnique.mockResolvedValueOnce(null);
    await expect(service.remove('missing', manager)).rejects.toThrow(
      NotFoundException,
    );

    prisma.expense.findUnique.mockResolvedValueOnce({
      id: 'exp-1',
      storeId: 's-1',
    });
    prisma.expense.delete.mockResolvedValueOnce({ id: 'exp-1' });
    await expect(service.remove('exp-1', manager)).resolves.toEqual({
      id: 'exp-1',
    });
  });
});
