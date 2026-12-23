import type { Request, Response } from 'express';
import { Role } from '../generated/prisma/enums';
import { AuthController } from './auth.controller';
import type { AuthService } from './auth.service';

jest.mock('../prisma/prisma.service', () => ({
  PrismaService: class PrismaService {},
}));

describe('AuthController', () => {
  const authResponse = {
    accessToken: 'acc-1',
    refreshToken: 'ref-1',
    user: { id: 'u-1', email: 'a@b.com', role: Role.STAFF },
  };
  const authService = {
    register: jest.fn().mockResolvedValue(authResponse),
    login: jest.fn().mockResolvedValue(authResponse),
    refresh: jest.fn().mockResolvedValue(authResponse),
    logout: jest.fn().mockResolvedValue({ success: true }),
    logoutAll: jest.fn().mockResolvedValue({ success: true }),
    changePassword: jest.fn().mockResolvedValue(authResponse),
    getProfile: jest.fn().mockResolvedValue(authResponse.user),
    listSessions: jest.fn().mockResolvedValue([{ id: 'sess-1' }]),
    revokeSession: jest.fn().mockResolvedValue({ message: 'Session revoked' }),
    updateProfile: jest.fn().mockResolvedValue(authResponse.user),
    uploadAvatar: jest.fn().mockResolvedValue(authResponse.user),
    setupTotp: jest.fn().mockResolvedValue({
      secret: 'ABC',
      otpauthUri: 'otpauth://',
      totpEnabled: false,
    }),
    enableTotp: jest.fn().mockResolvedValue({ totpEnabled: true }),
    disableTotp: jest.fn().mockResolvedValue({ totpEnabled: false }),
  };

  let controller: AuthController;
  let res: { cookie: jest.Mock; clearCookie: jest.Mock };

  beforeEach(() => {
    jest.clearAllMocks();
    controller = new AuthController(
      authService as unknown as AuthService,
      {} as never,
    );
    res = { cookie: jest.fn(), clearCookie: jest.fn() };
  });

  it('sets HttpOnly refresh cookie on register, login, refresh, and changePassword', async () => {
    await controller.register(
      { email: 'a@b.com', password: 'password123' },
      res as unknown as Response,
    );
    await controller.login(
      { email: 'a@b.com', password: 'password123' },
      res as unknown as Response,
    );
    await controller.refresh(
      {},
      { headers: { cookie: 'other=1; storepilot_rt=cookie-token' } } as Request,
      res as unknown as Response,
    );
    expect(authService.refresh).toHaveBeenCalledWith({
      refreshToken: 'cookie-token',
    });

    await controller.refresh(
      { refreshToken: 'body-token' },
      { headers: {} } as Request,
      res as unknown as Response,
    );
    expect(authService.refresh).toHaveBeenCalledWith({
      refreshToken: 'body-token',
    });

    await controller.refresh(
      {},
      { headers: { cookie: 'other=1' } } as Request,
      res as unknown as Response,
    );
    expect(authService.refresh).toHaveBeenCalledWith({
      refreshToken: undefined,
    });

    await controller.changePassword(
      { userId: 'u-1', email: 'a@b.com', role: Role.STAFF },
      { currentPassword: 'old', newPassword: 'newpassword123' },
      res as unknown as Response,
    );
    expect(res.cookie).toHaveBeenCalledTimes(6);
  });

  it('clears refresh cookie on logout and logoutAll and returns profile/management info', async () => {
    await controller.logout(
      {},
      { headers: { cookie: 'storepilot_rt=cookie-token' } } as Request,
      res as unknown as Response,
    );
    expect(authService.logout).toHaveBeenCalledWith({
      refreshToken: 'cookie-token',
    });

    await controller.logoutAll(
      { userId: 'u-1', email: 'a@b.com', role: Role.STAFF },
      res as unknown as Response,
    );
    expect(res.clearCookie).toHaveBeenCalledTimes(2);

    await expect(
      controller.me({ userId: 'u-1', email: 'a@b.com', role: Role.STAFF }),
    ).resolves.toEqual(authResponse.user);
    expect(
      controller.managementOnly({
        userId: 'u-1',
        email: 'a@b.com',
        role: Role.OWNER,
      }),
    ).toEqual({
      message: 'Protected management route',
      user: { userId: 'u-1', email: 'a@b.com', role: Role.OWNER },
    });

    await expect(
      controller.sessions({
        userId: 'u-1',
        email: 'a@b.com',
        role: Role.STAFF,
      }),
    ).resolves.toEqual([{ id: 'sess-1' }]);
    await expect(
      controller.revokeSession(
        { userId: 'u-1', email: 'a@b.com', role: Role.STAFF },
        'sess-1',
      ),
    ).resolves.toEqual({ message: 'Session revoked' });

    const owner = { userId: 'u-1', email: 'a@b.com', role: Role.OWNER };
    await expect(
      controller.updateProfile(owner, { name: 'Alex' }),
    ).resolves.toEqual(authResponse.user);
    await expect(
      controller.uploadAvatar(owner, { dataUrl: 'https://cdn.example/a.png' }),
    ).resolves.toEqual(authResponse.user);
    await expect(controller.setupTotp(owner)).resolves.toMatchObject({
      totpEnabled: false,
    });
    await expect(
      controller.enableTotp(owner, { code: '123456' }),
    ).resolves.toEqual({ totpEnabled: true });
    await expect(
      controller.disableTotp(owner, { code: '123456' }),
    ).resolves.toEqual({ totpEnabled: false });
  });
});
