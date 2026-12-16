import * as bcrypt from 'bcryptjs';
import { ConflictException, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Role } from '../generated/prisma/enums';
import { PrismaService } from '../prisma/prisma.service';
import { AuthService } from './auth.service';

jest.mock('../prisma/prisma.service', () => ({
  PrismaService: class PrismaService {},
}));

describe('AuthService', () => {
  type MockPrisma = {
    user: {
      findUnique: jest.Mock;
      create: jest.Mock;
      findUniqueOrThrow: jest.Mock;
      update: jest.Mock;
    };
    refreshToken: {
      create: jest.Mock;
      findFirst: jest.Mock;
      findMany: jest.Mock;
      update: jest.Mock;
      updateMany: jest.Mock;
    };
  };

  type MockJwtService = {
    signAsync: jest.Mock;
  };

  const user = {
    id: 'user-1',
    email: 'staff@storepilot.local',
    passwordHash:
      '$2a$12$Kw5V5q4k7tBvF4f1s6EzWeR2zRgrKcRGkN9AvZxse6V.CTaV87T7S',
    name: 'Store Staff',
    role: Role.STAFF,
    isBanned: false,
    storeId: null,
    branchId: null,
    createdAt: new Date('2026-06-06T00:00:00.000Z'),
    updatedAt: new Date('2026-06-06T00:00:00.000Z'),
  };

  const prisma: MockPrisma = {
    user: {
      findUnique: jest.fn(),
      create: jest.fn(),
      findUniqueOrThrow: jest.fn(),
      update: jest.fn(),
    },
    refreshToken: {
      create: jest.fn(),
      findFirst: jest.fn(),
      findMany: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn(),
    },
  };

  const jwtService: MockJwtService = {
    signAsync: jest.fn(),
  };

  let service: AuthService;

  beforeEach(() => {
    jest.clearAllMocks();
    service = new AuthService(
      prisma as unknown as PrismaService,
      jwtService as unknown as JwtService,
    );
    jwtService.signAsync.mockResolvedValue('access-token');
    prisma.refreshToken.create.mockResolvedValue({ id: 'refresh-token-row' });
  });

  it('registers a user and always assigns STAFF role with public auth data', async () => {
    prisma.user.findUnique.mockResolvedValue(null);
    prisma.user.create.mockResolvedValue(user);

    const result = await service.register({
      email: user.email,
      password: 'password123',
      name: user.name,
    });

    expect(prisma.user.create).toHaveBeenCalledWith({
      data: {
        email: user.email,
        passwordHash: expect.any(String) as unknown,
        name: user.name,
        role: Role.STAFF,
      },
    });
    expect(result.accessToken).toBe('access-token');
    expect(result.user).toEqual({
      id: user.id,
      email: user.email,
      name: user.name,
      avatarUrl: null,
      role: Role.STAFF,
      isBanned: false,
      storeId: null,
      branchId: null,
      createdAt: user.createdAt,
    });
    expect(prisma.refreshToken.create.mock.calls.length).toBeGreaterThan(0);
  });

  it('rejects duplicate registration emails', async () => {
    prisma.user.findUnique.mockResolvedValue(user);

    await expect(
      service.register({
        email: user.email,
        password: 'password123',
      }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('rejects invalid login credentials', async () => {
    prisma.user.findUnique.mockResolvedValue(null);

    await expect(
      service.login({ email: user.email, password: 'wrong-password' }),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('rejects banned users during login', async () => {
    prisma.user.findUnique.mockResolvedValue({ ...user, isBanned: true });

    await expect(
      service.login({ email: user.email, password: 'password123' }),
    ).rejects.toThrow('Your account is banned');
  });

  it('refreshes token successfully for active user', async () => {
    prisma.refreshToken.findFirst.mockResolvedValue({
      id: 'token-1',
      tokenHash: 'hash',
      user,
    });
    prisma.refreshToken.update.mockResolvedValue({ id: 'token-1' });

    const result = await service.refresh({
      refreshToken: 'valid-refresh-token',
    });

    expect(prisma.refreshToken.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'token-1' },
        data: expect.objectContaining({
          revokedAt: expect.any(Date) as unknown,
        }) as unknown,
      }),
    );
    expect(result.accessToken).toBe('access-token');
    expect(result.user.email).toBe(user.email);
  });

  it('rejects banned users during token refresh', async () => {
    prisma.refreshToken.findFirst.mockResolvedValue({
      id: 'token-1',
      tokenHash: 'hash',
      user: { ...user, isBanned: true },
    });
    prisma.refreshToken.update.mockResolvedValue({ id: 'token-1' });

    await expect(
      service.refresh({ refreshToken: 'valid-refresh-token' }),
    ).rejects.toThrow('Your account is banned');

    expect(prisma.refreshToken.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'token-1' },
      }),
    );
  });

  it('rejects invalid refresh tokens', async () => {
    prisma.refreshToken.findFirst.mockResolvedValue(null);

    await expect(
      service.refresh({ refreshToken: 'non-existent-token' }),
    ).rejects.toThrow('Invalid refresh token');
    await expect(service.refresh({})).rejects.toThrow('Invalid refresh token');
  });

  it('revokes entire token family on refresh token reuse and rejects expired tokens', async () => {
    prisma.refreshToken.findFirst.mockResolvedValueOnce({
      id: 'token-1',
      familyId: 'fam-1',
      revokedAt: new Date(),
      expiresAt: new Date(Date.now() + 60_000),
      user,
    });

    await expect(
      service.refresh({ refreshToken: 'reused-token' }),
    ).rejects.toThrow('Invalid refresh token');
    expect(prisma.refreshToken.updateMany).toHaveBeenCalledWith({
      where: { familyId: 'fam-1', revokedAt: null },
      data: expect.objectContaining({
        revokedAt: expect.any(Date) as unknown,
      }) as unknown,
    });

    prisma.refreshToken.findFirst.mockResolvedValueOnce({
      id: 'token-2',
      familyId: 'fam-2',
      revokedAt: null,
      expiresAt: new Date(Date.now() - 10_000),
      user,
    });
    await expect(
      service.refresh({ refreshToken: 'expired-token' }),
    ).rejects.toThrow('Invalid refresh token');
  });

  it('handles logout, logoutAll, getProfile, and changePassword', async () => {
    await expect(service.logout({})).resolves.toEqual({ success: true });
    await expect(service.logout({ refreshToken: 'rt-1' })).resolves.toEqual({
      success: true,
    });
    await expect(service.logoutAll(user.id)).resolves.toEqual({
      success: true,
    });

    prisma.user.findUniqueOrThrow.mockResolvedValueOnce({
      id: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
      isBanned: false,
      storeId: null,
      branchId: null,
      createdAt: user.createdAt,
    });
    await expect(service.getProfile(user.id)).resolves.toMatchObject({
      email: user.email,
    });

    await expect(
      service.changePassword(user.id, {
        currentPassword: 'samepassword',
        newPassword: 'samepassword',
      }),
    ).rejects.toThrow('different');

    const hashed = await bcrypt.hash('password123', 4);
    prisma.user.findUniqueOrThrow.mockResolvedValueOnce({
      ...user,
      passwordHash: hashed,
    });
    await expect(
      service.changePassword(user.id, {
        currentPassword: 'wrongpassword',
        newPassword: 'newpassword123',
      }),
    ).rejects.toThrow('Current password is incorrect');

    prisma.user.findUniqueOrThrow.mockResolvedValueOnce({
      ...user,
      passwordHash: hashed,
    });
    prisma.user.update = jest.fn().mockResolvedValueOnce(user);
    const changed = await service.changePassword(user.id, {
      currentPassword: 'password123',
      newPassword: 'newpassword123',
    });
    expect(changed.accessToken).toBe('access-token');
    expect(prisma.refreshToken.updateMany).toHaveBeenCalled();
  });

  it('lists and revokes active refresh sessions', async () => {
    prisma.refreshToken.findMany.mockResolvedValueOnce([
      { id: 'sess-1', familyId: 'fam-1' },
    ]);
    await expect(service.listSessions(user.id)).resolves.toEqual([
      { id: 'sess-1', familyId: 'fam-1' },
    ]);

    prisma.refreshToken.findFirst.mockResolvedValueOnce(null);
    await expect(service.revokeSession(user.id, 'missing')).rejects.toThrow(
      'Active session not found',
    );

    prisma.refreshToken.findFirst.mockResolvedValueOnce({
      id: 'sess-1',
      familyId: 'fam-1',
    });
    await expect(service.revokeSession(user.id, 'sess-1')).resolves.toEqual({
      message: 'Session revoked',
    });
    expect(prisma.refreshToken.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { userId: user.id, familyId: 'fam-1', revokedAt: null },
      }),
    );
  });

  it('updates user profile display name and validates avatar URL', async () => {
    const updatedUser = {
      ...user,
      name: 'Alex Owner',
      avatarUrl: null,
    };
    prisma.user.update.mockResolvedValueOnce(updatedUser);

    const result = await service.updateProfile(user.id, {
      name: '  Alex Owner  ',
      avatarUrl: null,
    });

    expect(result.name).toBe('Alex Owner');
    expect(prisma.user.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: user.id },
        data: { name: 'Alex Owner', avatarUrl: null },
      }),
    );

    await expect(
      service.updateProfile(user.id, { avatarUrl: 'javascript:alert(1)' }),
    ).rejects.toThrow('Profile image URL');
  });

  it('uploads and stores a validated profile avatar image', async () => {
    const tinyPng =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
    prisma.user.update.mockImplementationOnce(({ data }) =>
      Promise.resolve({
        ...user,
        avatarUrl: (data as { avatarUrl: string }).avatarUrl,
      }),
    );

    const result = await service.uploadAvatar(user.id, tinyPng);
    expect(result.avatarUrl).toMatch(/^\/api\/auth\/avatars\/user-1-\d+\.png$/);

    await expect(
      service.uploadAvatar(user.id, 'data:image/svg+xml;base64,PHN2Zz4='),
    ).rejects.toThrow('Profile image must be');
  });
});
