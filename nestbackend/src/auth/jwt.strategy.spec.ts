import { UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Role } from '../generated/prisma/enums';
import { PrismaService } from '../prisma/prisma.service';
import { JwtStrategy } from './jwt.strategy';

jest.mock('../prisma/prisma.service', () => ({
  PrismaService: class PrismaService {},
}));

describe('JwtStrategy', () => {
  const configService = {
    get: jest.fn((key: string) => {
      if (key === 'JWT_SECRET') return 'test-jwt-secret';
      return null;
    }),
  } as unknown as ConfigService;

  const prisma = {
    user: {
      findUnique: jest.fn(),
    },
  };

  let strategy: JwtStrategy;

  beforeEach(() => {
    jest.clearAllMocks();
    strategy = new JwtStrategy(
      configService,
      prisma as unknown as PrismaService,
    );
  });

  it('validates active user and returns current identity and role', async () => {
    prisma.user.findUnique.mockResolvedValue({
      id: 'user-1',
      email: 'staff@storepilot.local',
      role: Role.STAFF,
      isBanned: false,
      storeId: 'store-1',
      branchId: 'branch-1',
      _count: { refreshTokens: 1 },
    });

    const result = await strategy.validate({
      sub: 'user-1',
      email: 'staff@storepilot.local',
      role: 'OUTDATED_ROLE',
      sid: 'session-1',
    });

    expect(prisma.user.findUnique).toHaveBeenCalledWith({
      where: { id: 'user-1' },
      select: expect.objectContaining({
        _count: {
          select: {
            refreshTokens: {
              where: {
                familyId: 'session-1',
                revokedAt: null,
                expiresAt: { gt: expect.any(Date) as Date },
              },
            },
          },
        },
      }) as unknown,
    });
    expect(result).toEqual({
      userId: 'user-1',
      email: 'staff@storepilot.local',
      role: Role.STAFF,
      storeId: 'store-1',
      branchId: 'branch-1',
      sessionId: 'session-1',
    });
  });

  it('rejects a token whose session has ended, or that names none', async () => {
    prisma.user.findUnique.mockResolvedValue({
      id: 'user-1',
      isBanned: false,
      _count: { refreshTokens: 0 },
    });
    const token = { sub: 'user-1', email: 'a@b.com', role: Role.STAFF };
    await expect(
      strategy.validate({ ...token, sid: 'signed-out' }),
    ).rejects.toThrow('Session has ended');
    prisma.user.findUnique.mockResolvedValue({
      id: 'user-1',
      isBanned: false,
      _count: { refreshTokens: 1 },
    });
    await expect(strategy.validate(token as never)).rejects.toThrow(
      'Session has ended',
    );
  });

  it('rejects validation when user is not found in database', async () => {
    prisma.user.findUnique.mockResolvedValue(null);

    await expect(
      strategy.validate({
        sub: 'deleted-user',
        email: 'deleted@storepilot.local',
        role: Role.STAFF,
        sid: 'session-1',
      }),
    ).rejects.toThrow(UnauthorizedException);
  });

  it('rejects validation when user is banned', async () => {
    prisma.user.findUnique.mockResolvedValue({
      id: 'banned-user',
      email: 'banned@storepilot.local',
      role: Role.STAFF,
      isBanned: true,
    });

    await expect(
      strategy.validate({
        sub: 'banned-user',
        email: 'banned@storepilot.local',
        role: Role.STAFF,
        sid: 'session-1',
      }),
    ).rejects.toThrow('Your account is banned');
  });
});
