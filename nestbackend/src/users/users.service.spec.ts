import { BadRequestException, ConflictException } from '@nestjs/common';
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
    branch: { findUnique: jest.fn() },
    user: {
      create: jest.fn(),
      findMany: jest.fn(),
      findUniqueOrThrow: jest.fn(),
      update: jest.fn(),
      delete: jest.fn(),
      count: jest.fn(),
    },
    refreshToken: {
      updateMany: jest.fn(),
    },
    passwordResetToken: { deleteMany: jest.fn() },
    signInAttempt: { deleteMany: jest.fn() },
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

  it('revokes active refresh tokens and logs activity when a user is banned', async () => {
    const updatedUser = {
      id: 'user-1',
      email: 'user@storepilot.local',
      name: 'Staff',
      role: Role.STAFF,
      isBanned: true,
      storeId: null,
      branchId: null,
    };
    tx.$queryRaw.mockResolvedValue([
      { role: Role.STAFF, isBanned: false, storeId: null, branchId: null },
    ]);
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
    expect(tx.passwordResetToken.deleteMany).toHaveBeenCalledWith({
      where: { userId: 'user-1' },
    });
    expect(result.isBanned).toBe(true);
    expect(tx.activityEvent.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        action: 'USER_BANNED',
        actorId: 'owner-1',
        subjectId: 'user-1',
      }) as unknown,
    });
  });

  it('signs the user out everywhere when an owner sets a new password', async () => {
    prisma.user.update.mockResolvedValue({
      id: 'user-1',
      email: 'user@storepilot.local',
      isBanned: false,
    });
    tx.$queryRaw.mockResolvedValue([
      { role: Role.STAFF, isBanned: false, storeId: null, branchId: null },
    ]);

    await service.update('user-1', { password: 'new-pass-1' }, 'owner-1');

    expect(prisma.refreshToken.updateMany).toHaveBeenCalledWith({
      where: { userId: 'user-1', revokedAt: null },
      data: { revokedAt: expect.any(Date) as unknown },
    });
  });

  it('keeps the user signed in when neither the password nor the ban changes', async () => {
    const updatedUser = {
      id: 'user-1',
      email: 'user@storepilot.local',
      role: Role.MANAGER,
      isBanned: false,
    };
    prisma.user.update.mockResolvedValue(updatedUser);
    tx.$queryRaw.mockResolvedValue([
      { role: Role.STAFF, isBanned: false, storeId: null, branchId: null },
    ]);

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

  it('rejects a foreign branch before changing the account or sessions', async () => {
    tx.$queryRaw.mockResolvedValueOnce([{ role: Role.STAFF, storeId: 'mine' }]);
    tx.branch.findUnique.mockResolvedValueOnce({ id: 'b', storeId: 'other' });
    await expect(
      service.update('u', { branchId: 'b', isBanned: true }, 'admin'),
    ).rejects.toThrow('Selected branch does not belong to the chosen store');
    expect(tx.user.update).not.toHaveBeenCalled();
    expect(tx.refreshToken.updateMany).not.toHaveBeenCalled();
    expect(tx.activityEvent.create).not.toHaveBeenCalled();
  });

  it('blocks an owner from banning, demoting, or deleting their own account', async () => {
    await expect(
      service.update('owner-1', { isBanned: true }, 'owner-1'),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.update('owner-1', { role: Role.MANAGER }, 'owner-1'),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.remove('owner-1', 'owner-1')).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('prevents removing or demoting the last active owner', async () => {
    tx.$queryRaw.mockResolvedValue([
      { role: Role.OWNER, isBanned: false, storeId: null, branchId: null },
    ]);
    tx.user.count.mockResolvedValue(0);

    await expect(
      service.update('owner-2', { role: Role.MANAGER }, 'owner-1'),
    ).rejects.toBeInstanceOf(ConflictException);
    await expect(service.remove('owner-2', 'owner-1')).rejects.toBeInstanceOf(
      ConflictException,
    );
  });

  it('lists, finds, validates branch store on create, and deletes a non-owner user', async () => {
    const staff = {
      id: 'staff-1',
      email: 'staff@storepilot.local',
      name: 'Staff',
      role: Role.STAFF,
      isBanned: false,
      storeId: 'store-1',
      branchId: 'branch-1',
    };
    prisma.user.findMany.mockResolvedValueOnce([staff]);
    prisma.user.findUniqueOrThrow.mockResolvedValueOnce(staff);
    tx.branch.findUnique.mockResolvedValueOnce({
      id: 'branch-1',
      storeId: 'store-2',
    });

    await expect(
      service.findAll({
        search: 'Staff',
        storeId: 'store-1',
        page: 1,
        limit: 10,
      }),
    ).resolves.toEqual([staff]);
    await expect(service.findOne('staff-1')).resolves.toBe(staff);
    await expect(
      service.create({
        email: 'x@b.com',
        password: 'password123',
        storeId: 'store-1',
        branchId: 'branch-1',
      }),
    ).rejects.toThrow('does not belong to the chosen store');

    tx.$queryRaw.mockResolvedValueOnce([{ role: Role.STAFF, isBanned: false }]);
    tx.user.delete.mockResolvedValueOnce(staff);
    await expect(service.remove('staff-1', 'owner-1')).resolves.toBe(staff);
    expect(tx.activityEvent.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        action: 'USER_DELETED',
        subjectId: 'staff-1',
      }) as unknown,
    });

    // create with valid branchId inferring storeId, and update unban + branchId validation
    tx.branch.findUnique.mockResolvedValueOnce({
      id: 'branch-1',
      storeId: 'store-1',
    });
    prisma.user.create.mockResolvedValueOnce(staff);
    await expect(
      service.create({
        email: 'ok@b.com',
        password: 'password123',
        branchId: 'branch-1',
      }),
    ).resolves.toBe(staff);

    tx.branch.findUnique.mockResolvedValueOnce(null);
    await expect(
      service.create({
        email: 'bad@b.com',
        password: 'password123',
        branchId: 'missing-branch',
      }),
    ).rejects.toThrow('Choose a valid branch');

    tx.$queryRaw.mockResolvedValueOnce([
      { role: Role.STAFF, isBanned: true, storeId: 'store-1', branchId: null },
    ]);
    tx.branch.findUnique.mockResolvedValueOnce({
      id: 'branch-1',
      storeId: 'store-1',
    });
    tx.user.update.mockResolvedValueOnce({ ...staff, isBanned: false });
    await expect(
      service.update(
        'staff-1',
        { isBanned: false, branchId: 'branch-1', password: 'newpassword123' },
        'owner-1',
      ),
    ).resolves.toMatchObject({ isBanned: false });
  });
});
