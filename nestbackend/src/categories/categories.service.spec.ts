import type { PrismaService } from '../prisma/prisma.service';
import { CategoriesService } from './categories.service';

jest.mock('../prisma/prisma.service', () => ({
  PrismaService: class PrismaService {},
}));

describe('CategoriesService', () => {
  const prisma = {
    category: {
      create: jest.fn(),
      findMany: jest.fn(),
      findUniqueOrThrow: jest.fn(),
      update: jest.fn(),
      delete: jest.fn(),
    },
  };
  let service: CategoriesService;

  beforeEach(() => {
    jest.clearAllMocks();
    service = new CategoriesService(prisma as unknown as PrismaService);
  });

  it('scopes findAll by storeId when provided', async () => {
    prisma.category.findMany.mockResolvedValueOnce([]);

    await service.findAll('store-1');

    expect(prisma.category.findMany).toHaveBeenCalledWith({
      where: { storeId: 'store-1' },
      orderBy: { createdAt: 'desc' },
      include: { store: true },
    });
  });

  it('creates and deletes categories', async () => {
    const category = { id: 'cat-1', name: 'Beverages', storeId: 'store-1' };
    prisma.category.create.mockResolvedValueOnce(category);
    prisma.category.delete.mockResolvedValueOnce(category);

    await expect(
      service.create({ name: 'Beverages', storeId: 'store-1' }),
    ).resolves.toBe(category);
    await expect(service.remove('cat-1')).resolves.toBe(category);
  });
});
