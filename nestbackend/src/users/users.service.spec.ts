import { Role } from '../generated/prisma/enums';
import { PrismaService } from '../prisma/prisma.service';
import { UsersService } from './users.service';

jest.mock('../prisma/prisma.service', () => ({
  PrismaService: class PrismaService {},
}));

describe('UsersService', () => {
  const prisma = {
    user: {
      create: jest.fn(),
      findMany: jest.fn(),
      findUniqueOrThrow: jest.fn(),
      update: jest.fn(),
      delete: jest.fn(),
    },
    refreshToken: {
      updateMany: jest.fn(),
    },
  };

  let service: UsersService;

  beforeEach(() => {
    jest.clearAllMocks();
    service = new UsersService(prisma as unknown as PrismaService);
  });

  it('creates a user with hashed password and returns selected public fields', async () => {
    const createdUser = {
      id: 'user-1',
      email: 'new@storepilot.local',
      name: 'New User',
      role: Role.STAFF,
      isBanned: false,
      storeId: null,
      branchId: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    prisma.user.create.mockResolvedValue(createdUser);

    const result = await service.create({
      email: 'new@storepilot.local',
      password: 'password123',
      name: 'New User',
    });

    expect(prisma.user.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          email: 'new@storepilot.local',
          passwordHash: expect.any(String) as unknown,
          role: Role.STAFF,
        }) as unknown,
      }),
    );
    expect(result).toEqual(createdUser);
  });

  it('revokes active refresh tokens when a user is banned', async () => {
    const updatedUser = {
      id: 'user-1',
      email: 'user@storepilot.local',
      role: Role.STAFF,
      isBanned: true,
    };
    prisma.user.update.mockResolvedValue(updatedUser);
    prisma.refreshToken.updateMany.mockResolvedValue({ count: 2 });

    const result = await service.update('user-1', { isBanned: true });

    expect(prisma.user.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'user-1' },
        data: expect.objectContaining({ isBanned: true }) as unknown,
      }),
    );
    expect(prisma.refreshToken.updateMany).toHaveBeenCalledWith({
      where: { userId: 'user-1', revokedAt: null },
      data: expect.objectContaining({
        revokedAt: expect.any(Date) as unknown,
      }) as unknown,
    });
    expect(result.isBanned).toBe(true);
  });

  it('does not revoke refresh tokens when updating non-ban fields', async () => {
    const updatedUser = {
      id: 'user-1',
      email: 'user@storepilot.local',
      role: Role.MANAGER,
      isBanned: false,
    };
    prisma.user.update.mockResolvedValue(updatedUser);

    await service.update('user-1', { role: Role.MANAGER });

    expect(prisma.refreshToken.updateMany).not.toHaveBeenCalled();
  });
});
