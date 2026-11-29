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
    };
    refreshToken: {
      create: jest.Mock;
      findFirst: jest.Mock;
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
    },
    refreshToken: {
      create: jest.fn(),
      findFirst: jest.fn(),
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
      role: Role.STAFF,
      isBanned: false,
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
  });
});
