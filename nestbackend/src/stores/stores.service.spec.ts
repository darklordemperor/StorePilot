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
});
