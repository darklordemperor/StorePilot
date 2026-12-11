import { ConflictException } from '@nestjs/common';
import type { PrismaService } from '../prisma/prisma.service';
import { StoresService } from './stores.service';

jest.mock('../prisma/prisma.service', () => ({
  PrismaService: class PrismaService {},
}));

describe('StoresService', () => {
  it.each([
    new Error('restrict violation', { cause: { code: '23001' } }),
    Object.assign(new Error('foreign key violation'), { code: 'P2003' }),
  ])('reports protected history as a conflict for %s', async (error) => {
    const prisma = { store: { delete: jest.fn().mockRejectedValue(error) } };
    const service = new StoresService(prisma as unknown as PrismaService);

    await expect(service.remove('store-1')).rejects.toBeInstanceOf(
      ConflictException,
    );
  });

  it('creates, lists, finds, and updates stores', async () => {
    const store = { id: 'store-1', name: 'Main', currency: 'USD' };
    const prisma = {
      store: {
        create: jest.fn().mockResolvedValue(store),
        findMany: jest.fn().mockResolvedValue([store]),
        findUniqueOrThrow: jest.fn().mockResolvedValue(store),
        update: jest.fn().mockResolvedValue(store),
        delete: jest.fn().mockResolvedValue(store),
      },
    };
    const service = new StoresService(prisma as unknown as PrismaService);

    await expect(service.create({ name: 'Main' })).resolves.toBe(store);
    await expect(service.findAll('store-1')).resolves.toEqual([store]);
    await expect(service.findOne('store-1')).resolves.toBe(store);
    await expect(service.update('store-1', { currency: 'THB' })).resolves.toBe(
      store,
    );
    await expect(service.remove('store-1')).resolves.toBe(store);
  });
});
