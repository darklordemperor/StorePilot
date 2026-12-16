jest.mock('../prisma/prisma.service', () => ({
  PrismaService: class PrismaService {},
}));

import {
  ExecutionContext,
  ForbiddenException,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ApiKeysService } from '../api-keys/api-keys.service';
import { JwtAuthGuard } from './jwt-auth.guard';

function makeContext(headers: Record<string, string | undefined>) {
  const request: {
    headers: Record<string, string | undefined>;
    user?: unknown;
  } = {
    headers,
  };
  const ctx = {
    switchToHttp: () => ({ getRequest: () => request }),
    getHandler: () => () => undefined,
    getClass: () => class Dummy {},
  } as unknown as ExecutionContext;
  return { ctx, request };
}

describe('JwtAuthGuard (X-API-Key support)', () => {
  it('authenticates a valid store-scoped API key with matching scope', async () => {
    const reflector = {
      getAllAndOverride: jest.fn().mockReturnValue(['orders:read']),
    } as unknown as Reflector;
    const apiKeysService = {
      verifyKey: jest.fn().mockResolvedValue({
        id: 'key-1',
        storeId: 'store-1',
        scopes: ['orders:read', 'inventory:read'],
      }),
    } as unknown as ApiKeysService;

    const guard = new JwtAuthGuard(reflector, apiKeysService);
    const { ctx, request } = makeContext({ 'x-api-key': 'sp_live_abc_secret' });

    await expect(guard.canActivate(ctx)).resolves.toBe(true);
    expect(request.user).toEqual({
      userId: 'apikey:key-1',
      email: 'apikey:key-1@storepilot.local',
      role: 'STAFF',
      storeId: 'store-1',
      branchId: null,
    });
  });

  it('rejects API keys on endpoints without @RequireApiKeyScopes', async () => {
    const reflector = {
      getAllAndOverride: jest.fn().mockReturnValue(undefined),
    } as unknown as Reflector;
    const apiKeysService = {
      verifyKey: jest.fn(),
    } as unknown as ApiKeysService;
    const guard = new JwtAuthGuard(reflector, apiKeysService);
    const { ctx } = makeContext({ 'x-api-key': 'sp_live_abc_secret' });

    await expect(guard.canActivate(ctx)).rejects.toThrow(ForbiddenException);
  });

  it('rejects invalid or expired API keys with 401', async () => {
    const reflector = {
      getAllAndOverride: jest.fn().mockReturnValue(['orders:read']),
    } as unknown as Reflector;
    const apiKeysService = {
      verifyKey: jest.fn().mockResolvedValue(null),
    } as unknown as ApiKeysService;
    const guard = new JwtAuthGuard(reflector, apiKeysService);
    const { ctx } = makeContext({ 'x-api-key': 'sp_live_invalid' });

    await expect(guard.canActivate(ctx)).rejects.toThrow(UnauthorizedException);
  });

  it('rejects API keys missing a required scope with 403', async () => {
    const reflector = {
      getAllAndOverride: jest.fn().mockReturnValue(['reports:read']),
    } as unknown as Reflector;
    const apiKeysService = {
      verifyKey: jest.fn().mockResolvedValue({
        id: 'key-2',
        storeId: 'store-1',
        scopes: ['orders:read'],
      }),
    } as unknown as ApiKeysService;
    const guard = new JwtAuthGuard(reflector, apiKeysService);
    const { ctx } = makeContext({ 'x-api-key': 'sp_live_valid' });

    await expect(guard.canActivate(ctx)).rejects.toThrow(ForbiddenException);
  });

  it('supports wildcard scope, array header, and rejects when service unavailable', async () => {
    const reflector = {
      getAllAndOverride: jest.fn().mockReturnValue(['reports:read']),
    } as unknown as Reflector;
    const noServiceGuard = new JwtAuthGuard(reflector, undefined);
    await expect(
      noServiceGuard.canActivate(makeContext({ 'x-api-key': 'sp_live_x' }).ctx),
    ).rejects.toThrow(UnauthorizedException);

    const apiKeysService = {
      verifyKey: jest.fn().mockResolvedValue({
        id: 'key-wild',
        storeId: 'store-1',
        scopes: ['*'],
      }),
    } as unknown as ApiKeysService;
    const guard = new JwtAuthGuard(reflector, apiKeysService);
    const request: { headers: Record<string, string[]>; user?: unknown } = {
      headers: { 'x-api-key': ['sp_live_wild'] },
    };
    const ctx = {
      switchToHttp: () => ({ getRequest: () => request }),
      getHandler: () => () => undefined,
      getClass: () => class Dummy {},
    } as unknown as ExecutionContext;
    await expect(guard.canActivate(ctx)).resolves.toBe(true);
  });
});
