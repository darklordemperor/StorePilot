import { Role } from '../generated/prisma/enums';
import { PrismaService } from '../prisma/prisma.service';
import { UsersService } from './users.service';

jest.mock('../prisma/prisma.service', () => ({
  PrismaService: class PrismaService {},
}));

describe('UsersService', () => {
  const tx = {
    $queryRaw: jest.fn(),
    activityEvent: { create: jest.fn() },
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
  const prisma = {
    ...tx,
    $transaction: (operation: (client: typeof tx) => unknown) => operation(tx),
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

    const result = await service.update(
      'user-1',
      { isBanned: true },
      'owner-1',
    );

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
    expect(tx.activityEvent.create).not.toHaveBeenCalled();
  });

  it('does not revoke refresh tokens when updating non-ban fields', async () => {
    const updatedUser = {
      id: 'user-1',
      email: 'user@storepilot.local',
      role: Role.MANAGER,
      isBanned: false,
    };
    prisma.user.update.mockResolvedValue(updatedUser);
    tx.$queryRaw.mockResolvedValue([{ role: Role.STAFF }]);

    await service.update('user-1', { role: Role.MANAGER }, 'owner-1');

    expect(prisma.refreshToken.updateMany).not.toHaveBeenCalled();
    expect(tx.activityEvent.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        action: 'USER_ROLE_CHANGED',
        actorId: 'owner-1',
        subjectId: 'user-1',
        previousRole: Role.STAFF,
        newRole: Role.MANAGER,
      }) as unknown,
    });
  });
});
