import { staffFixture } from '../../test/unit-fixtures';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as bcrypt from 'bcryptjs';
import { ConflictException, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Role } from '../generated/prisma/enums';
import { PrismaService } from '../prisma/prisma.service';
import { AuthService } from './auth.service';
import type { EmailConfirmationService } from './email-confirmation.service';
import { generateTotpCode } from './totp.util';

jest.mock('../prisma/prisma.service', () => ({
  PrismaService: class PrismaService {},
}));

describe('AuthService', () => {
  function arrange() {
    type MockPrisma = {
      user: {
        findUnique: jest.Mock;
        create: jest.Mock;
        findUniqueOrThrow: jest.Mock;
        update: jest.Mock;
        count: jest.Mock;
      };
      passwordResetToken: { deleteMany: jest.Mock };
      signInAttempt: { deleteMany: jest.Mock };
      $queryRaw: jest.Mock;
      $transaction: jest.Mock;
      $executeRaw: jest.Mock;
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

    const user = staffFixture();

    const prisma: MockPrisma = {
      user: {
        findUnique: jest.fn(),
        create: jest.fn(),
        findUniqueOrThrow: jest.fn(),
        update: jest.fn(),
        count: jest.fn(),
      },
      passwordResetToken: { deleteMany: jest.fn() },
      signInAttempt: { deleteMany: jest.fn() },
      $queryRaw: jest.fn(),
      $transaction: jest.fn((run: (tx: unknown) => unknown) => run(prisma)),
      $executeRaw: jest.fn(),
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

    const emailConfirmation = { isRequired: jest.fn(), request: jest.fn() };

    const service = new AuthService(
      prisma as unknown as PrismaService,
      jwtService as unknown as JwtService,
      emailConfirmation as unknown as EmailConfirmationService,
    );
    emailConfirmation.isRequired.mockReturnValue(false);
    prisma.$queryRaw.mockResolvedValue([
      { attempts: 1, lastAttemptAt: new Date() },
    ]);
    jwtService.signAsync.mockResolvedValue('access-token');
    prisma.refreshToken.create.mockResolvedValue({ id: 'refresh-token-row' });

    return { prisma, user, service };
  }
  type Fixture = ReturnType<typeof arrange>;
  let prisma: Fixture['prisma'];
  let user: Fixture['user'];
  let service: Fixture['service'];
  beforeEach(() => {
    ({ prisma, user, service } = arrange());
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
        emailConfirmationPending: false,
      },
    });
    if ('confirmationRequired' in result) throw new Error('not signed in');
    expect(result.accessToken).toBe('access-token');
    expect(result.user).toEqual({
      id: user.id,
      email: user.email,
      name: user.name,
      avatarUrl: null,
      totpEnabled: false,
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

  it.each(['2a', '2b', '2y'])(
    'accepts existing %s passwords with Unicode',
    async (prefix) => {
      const password = 'ร้านค้า-StorePilot-42';
      const hash = await bcrypt.hash(password, 4);
      prisma.user.findUnique.mockResolvedValue({
        ...user,
        passwordHash: '$' + prefix + hash.slice(3),
        isBanned: true,
      });
      await expect(
        service.login({ email: user.email, password }),
      ).rejects.toThrow('Your account is banned');
      await expect(
        service.login({ email: user.email, password: password + 'x' }),
      ).rejects.toThrow('Invalid email or password');
    },
  );

  it('checks each sign-in, sweeps once and clears only after verification', async () => {
    const passwordHash = await bcrypt.hash('correct-password', 4);
    prisma.user.findUnique.mockResolvedValue({ ...user, passwordHash });
    const login = (password: string) =>
      service.login({ email: user.email, password });
    await expect(login('incorrect')).rejects.toThrow(
      'Invalid email or password',
    );
    expect(prisma.$executeRaw).not.toHaveBeenCalled();
    await expect(login('correct-password')).resolves.toHaveProperty(
      'accessToken',
    );
    expect(prisma.$queryRaw).toHaveBeenCalledTimes(2);
    expect(prisma.signInAttempt.deleteMany).toHaveBeenCalledTimes(1);
    expect(prisma.$executeRaw).toHaveBeenCalledTimes(1);
  });

  it('rejects banned users during login', async () => {
    const passwordHash = await bcrypt.hash('password123', 4);
    prisma.user.findUnique.mockResolvedValue({
      ...user,
      passwordHash,
      isBanned: true,
    });

    await expect(
      service.login({ email: user.email, password: 'password123' }),
    ).rejects.toThrow('Your account is banned');
    // Only someone who knows the password may learn that.
    await expect(
      service.login({ email: user.email, password: 'wrong-password' }),
    ).rejects.toThrow('Invalid email or password');
  });

  it('checks no password while an address is locked', async () => {
    prisma.$queryRaw.mockResolvedValue([
      { attempts: 11, lastAttemptAt: new Date() },
    ]);
    await expect(
      service.login({ email: user.email, password: 'password123' }),
    ).rejects.toMatchObject({
      status: 429,
      response: { code: 'SIGN_IN_LOCKED' },
    });
    expect(prisma.user.findUnique).not.toHaveBeenCalled();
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

    expect(prisma.refreshToken.create).not.toHaveBeenCalled();
  });

  it('rejects invalid refresh tokens', async () => {
    prisma.refreshToken.findFirst.mockResolvedValue(null);

    await expect(
      service.refresh({ refreshToken: 'non-existent-token' }),
    ).rejects.toThrow('Invalid refresh token');
    await expect(service.refresh({})).rejects.toThrow('Invalid refresh token');
  });

  it('revokes entire token family on refresh token reuse and rejects expired tokens', async () => {
    const reused = {
      id: 'token-1',
      familyId: 'fam-1',
      revokedAt: new Date(),
      expiresAt: new Date(Date.now() + 60_000),
      user,
    };
    prisma.refreshToken.findFirst
      .mockResolvedValueOnce({ userId: user.id })
      .mockResolvedValueOnce(reused)
      .mockResolvedValueOnce(null);

    await expect(
      service.refresh({ refreshToken: 'reused-token' }),
    ).rejects.toThrow('Invalid refresh token');
    expect(prisma.refreshToken.updateMany).toHaveBeenCalledWith({
      where: { familyId: 'fam-1', revokedAt: null },
      data: expect.objectContaining({
        revokedAt: expect.any(Date) as unknown,
      }) as unknown,
    });

    prisma.refreshToken.findFirst.mockResolvedValueOnce({ userId: user.id });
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

  it('uploads a validated profile avatar image and deletes the one it replaces', async () => {
    const uploads = mkdtempSync(join(tmpdir(), 'storepilot-avatar-'));
    const previousDir = process.env.PRODUCT_UPLOAD_DIR;
    process.env.PRODUCT_UPLOAD_DIR = uploads;
    const tinyPng =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAQAAAADCAIAAAA7ljmRAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAEUlEQVQImWP4z8AARwgWOgcA9TEL9UV+YsgAAAAASUVORK5CYII=';
    prisma.user.update.mockImplementationOnce(({ data }) =>
      Promise.resolve({
        ...user,
        avatarUrl: (data as { avatarUrl: string }).avatarUrl,
      }),
    );

    const result = await service.uploadAvatar(user.id, tinyPng);
    expect(result.avatarUrl).toMatch(
      /^\/api\/auth\/avatars\/user-1-[a-f0-9-]+-avatar\.webp$/,
    );
    expect(readdirSync(join(uploads, 'avatars'))).toHaveLength(1);

    prisma.user.findUnique.mockResolvedValueOnce(result);
    prisma.user.update.mockResolvedValueOnce({ ...user, avatarUrl: null });
    prisma.user.count.mockResolvedValueOnce(0);
    await service.updateProfile(user.id, { avatarUrl: null });
    expect(readdirSync(join(uploads, 'avatars'))).toEqual([]);

    await expect(
      service.uploadAvatar(user.id, 'data:image/svg+xml;base64,PHN2Zz4='),
    ).rejects.toThrow('Profile image must be');
    if (previousDir === undefined) delete process.env.PRODUCT_UPLOAD_DIR;
    else process.env.PRODUCT_UPLOAD_DIR = previousDir;
    rmSync(uploads, { recursive: true });
  });

  it('supports TOTP 2FA setup, enable, login verification, and disable', async () => {
    prisma.user.findUnique.mockResolvedValueOnce({
      id: user.id,
      email: user.email,
      totpEnabled: false,
    });
    prisma.user.update.mockResolvedValueOnce(user);
    const setup = await service.setupTotp(user.id);
    expect(setup.secret).toMatch(/^[A-Z2-7]{32}$/);
    expect(setup.otpauthUri).toContain('otpauth://totp/');

    const validCode = generateTotpCode(setup.secret);
    prisma.user.findUnique.mockResolvedValueOnce({
      id: user.id,
      totpSecret: setup.secret,
    });
    await expect(service.enableTotp(user.id, '000000')).rejects.toThrow(
      'Invalid two-factor authentication code',
    );

    prisma.user.findUnique.mockResolvedValueOnce({
      id: user.id,
      totpSecret: setup.secret,
    });
    prisma.user.update.mockResolvedValueOnce({ ...user, totpEnabled: true });
    await expect(service.enableTotp(user.id, validCode)).resolves.toEqual({
      totpEnabled: true,
      recoveryCodes: expect.any(Array) as unknown,
    });

    prisma.user.findUnique.mockResolvedValueOnce({
      ...user,
      totpEnabled: true,
    });
    await expect(service.setupTotp(user.id)).rejects.toThrow('Turn off 2FA');

    const hashed = await bcrypt.hash('password123', 4);
    const totpUser = {
      ...user,
      passwordHash: hashed,
      totpEnabled: true,
      totpSecret: setup.secret,
    };
    prisma.user.findUnique.mockResolvedValueOnce(totpUser);
    await expect(
      service.login({ email: user.email, password: 'password123' }),
    ).rejects.toThrow('Two-factor authentication code required');

    prisma.user.findUnique.mockResolvedValueOnce(totpUser);
    await expect(
      service.login({
        email: user.email,
        password: 'password123',
        totpCode: '000000',
      }),
    ).rejects.toThrow('Invalid two-factor authentication code');

    prisma.user.findUnique.mockResolvedValueOnce(totpUser);
    const loggedIn = await service.login({
      email: user.email,
      password: 'password123',
      totpCode: validCode,
    });
    expect(loggedIn.accessToken).toBe('access-token');

    prisma.user.findUnique.mockResolvedValueOnce({
      id: user.id,
      totpSecret: setup.secret,
      totpEnabled: true,
    });
    prisma.user.update.mockResolvedValueOnce({ ...user, totpEnabled: false });
    await expect(service.disableTotp(user.id, validCode)).resolves.toEqual({
      totpEnabled: false,
    });

    // Edge error branches for TOTP
    prisma.user.findUnique.mockResolvedValueOnce(null);
    await expect(service.setupTotp('missing')).rejects.toThrow(
      'User not found',
    );
    prisma.user.findUnique.mockResolvedValueOnce({
      id: user.id,
      totpSecret: null,
    });
    await expect(service.enableTotp(user.id, validCode)).rejects.toThrow(
      'not been initiated',
    );
    prisma.user.findUnique.mockResolvedValueOnce({
      id: user.id,
      totpEnabled: false,
      totpSecret: null,
    });
    await expect(service.disableTotp(user.id, validCode)).rejects.toThrow(
      'not currently enabled',
    );
    prisma.user.findUnique.mockResolvedValueOnce({
      id: user.id,
      totpEnabled: true,
      totpSecret: setup.secret,
    });
    await expect(service.disableTotp(user.id, '000000')).rejects.toThrow(
      'Invalid two-factor',
    );
  });
});
