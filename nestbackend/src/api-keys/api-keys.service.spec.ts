import {
  extractJwtKid,
  resolveJwtKeyring,
  resolveSecretForToken,
} from '../auth/jwt-keyring';
import { PrismaService } from '../prisma/prisma.service';
import { WebhooksService } from '../webhooks/webhooks.service';
import { ApiKeysController } from './api-keys.controller';
import {
  ApiKeysService,
  generateApiKeyPair,
  hashApiKey,
} from './api-keys.service';

jest.mock('../prisma/prisma.service', () => ({
  PrismaService: class PrismaService {},
}));

describe('Automated Key Rotation & API Keys', () => {
  it('resolves multi-key JWT keyring by kid and falls back to JWT_SECRET', () => {
    const keyring = resolveJwtKeyring('k2:new-secret,k1:old-secret', 'legacy');
    expect(keyring.active).toEqual({ kid: 'k2', secret: 'new-secret' });

    const encodeHeader = (obj: object) =>
      `${Buffer.from(JSON.stringify(obj)).toString('base64url')}.e30.sig`;

    const tokenK1 = encodeHeader({ alg: 'HS256', kid: 'k1' });
    const tokenK2 = encodeHeader({ alg: 'HS256', kid: 'k2' });
    const tokenLegacy = encodeHeader({ alg: 'HS256' });

    expect(extractJwtKid(tokenK1)).toBe('k1');
    expect(resolveSecretForToken(tokenK1, keyring)).toBe('old-secret');
    expect(resolveSecretForToken(tokenK2, keyring)).toBe('new-secret');
    expect(resolveSecretForToken(tokenLegacy, keyring)).toBe('new-secret');

    const single = resolveJwtKeyring(undefined, 'only-secret');
    expect(single.active).toEqual({ kid: 'default', secret: 'only-secret' });
    expect(() => resolveJwtKeyring(undefined, undefined)).toThrow(
      'JWT_SECRET or JWT_KEYS is required',
    );

    // The example secret is public, so production must not start with it.
    const example = 'change-me-in-production';
    expect(resolveJwtKeyring(undefined, example).active.secret).toBe(example);
    const originalEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    try {
      expect(() => resolveJwtKeyring(undefined, example)).toThrow('example');
      expect(() => resolveJwtKeyring(`k1:real,k0:${example}`)).toThrow(
        'example',
      );
      const key = 'test-only-material'.repeat(2);
      expect(resolveJwtKeyring(undefined, key).active.secret).toBe(key);
      expect(() => resolveJwtKeyring(undefined, 'real')).toThrow('32');
      expect(() => resolveJwtKeyring(`k1:${key},k0:short`)).toThrow('32');
      expect(() => resolveJwtKeyring(`k1:${key},k1:${key}`)).toThrow(
        'JWT_KEYS',
      );
      expect(() => resolveJwtKeyring('broken', key)).toThrow('JWT_KEYS');
    } finally {
      process.env.NODE_ENV = originalEnv;
    }
  });

  it('creates, verifies, rotates, and revokes store-scoped hashed API keys', async () => {
    const prisma = {
      apiKey: {
        findMany: jest.fn(),
        findUnique: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
      },
      $transaction: jest.fn((ops: Promise<unknown>[]) => Promise.all(ops)),
    };
    const service = new ApiKeysService(prisma as unknown as PrismaService);

    const pair = generateApiKeyPair();
    expect(pair.plaintext.startsWith(`${pair.keyPrefix}_`)).toBe(true);
    expect(hashApiKey(pair.plaintext)).toBe(pair.keyHash);

    prisma.apiKey.create.mockImplementationOnce(
      ({
        data,
      }: {
        data: {
          keyPrefix: string;
          name: string;
          storeId: string;
          scopes: string[];
        };
      }) =>
        Promise.resolve({
          id: 'key-1',
          storeId: data.storeId,
          name: data.name,
          keyPrefix: data.keyPrefix,
          scopes: data.scopes,
          revokedAt: null,
          expiresAt: new Date(Date.now() + 86_400_000),
          lastUsedAt: null,
          createdById: 'owner-1',
          createdAt: new Date(),
          updatedAt: new Date(),
        }),
    );

    const created = await service.create(
      {
        storeId: 'store-1',
        name: 'ERP Sync',
        scopes: ['ORDERS:READ', 'orders:read'],
        expiresInDays: 30,
      },
      {
        userId: 'owner-1',
        email: 'o@local',
        role: 'OWNER',
        storeId: 'store-1',
        branchId: null,
      },
    );

    expect(created.apiKey.startsWith('sp_live_')).toBe(true);
    expect(created.scopes).toEqual(['orders:read']);

    // Verify valid key
    prisma.apiKey.findUnique.mockResolvedValueOnce({
      id: 'key-1',
      storeId: 'store-1',
      scopes: ['orders:read'],
      expiresAt: new Date(Date.now() + 86_400_000),
      revokedAt: null,
    });
    prisma.apiKey.update.mockResolvedValueOnce({});
    const verified = await service.verifyKey(created.apiKey);
    expect(verified).toEqual({
      id: 'key-1',
      storeId: 'store-1',
      scopes: ['orders:read'],
    });

    // Rotate key atomically
    prisma.apiKey.findUnique.mockResolvedValueOnce({
      id: 'key-1',
      storeId: 'store-1',
      name: 'ERP Sync',
      keyPrefix: created.keyPrefix,
      scopes: ['orders:read'],
      revokedAt: null,
      createdById: 'owner-1',
    });
    prisma.apiKey.update.mockResolvedValueOnce({
      id: 'key-1',
      revokedAt: new Date(),
    });
    prisma.apiKey.create.mockResolvedValueOnce({
      id: 'key-2',
      storeId: 'store-1',
      name: 'ERP Sync',
      keyPrefix: 'sp_live_new',
      scopes: ['orders:read'],
      revokedAt: null,
    });

    const rotated = await service.rotate('key-1', { expiresInDays: 60 });
    expect(rotated.id).toBe('key-2');
    expect(rotated.rotatedFromId).toBe('key-1');
    expect(rotated.apiKey.startsWith('sp_live_')).toBe(true);

    // Additional edge branches: findAll, validation errors, revoke, expired/revoked verify
    prisma.apiKey.findMany.mockResolvedValueOnce([{ id: 'key-2' }]);
    await expect(service.findAll({ storeId: 'store-1' })).resolves.toEqual([
      { id: 'key-2' },
    ]);
    await expect(
      service.create({
        storeId: 'store-1',
        name: '   ',
        scopes: ['orders:read'],
      }),
    ).rejects.toThrow('API key name is required');
    await expect(
      service.create({ storeId: 'store-1', name: 'Valid', scopes: ['   '] }),
    ).rejects.toThrow('At least one API key scope is required');

    prisma.apiKey.findUnique.mockResolvedValueOnce(null);
    await expect(service.rotate('missing', {})).rejects.toThrow('not found');
    prisma.apiKey.findUnique.mockResolvedValueOnce({
      id: 'key-1',
      storeId: 'store-1',
      revokedAt: new Date(),
    });
    await expect(service.rotate('key-1', {})).rejects.toThrow('revoked');

    prisma.apiKey.findUnique.mockResolvedValueOnce(null);
    await expect(service.revoke('missing')).rejects.toThrow('not found');
    prisma.apiKey.findUnique.mockResolvedValueOnce({
      id: 'key-2',
      storeId: 'store-1',
      revokedAt: null,
    });
    prisma.apiKey.update.mockResolvedValueOnce({
      id: 'key-2',
      revokedAt: new Date(),
    });
    await expect(service.revoke('key-2')).resolves.toMatchObject({
      id: 'key-2',
    });

    prisma.apiKey.findUnique.mockResolvedValueOnce({
      id: 'key-exp',
      storeId: 'store-1',
      scopes: ['orders:read'],
      revokedAt: null,
      expiresAt: new Date(Date.now() - 1_000),
    });
    await expect(service.verifyKey('sp_live_expired')).resolves.toBeNull();
  });

  it('rotates webhook secret with 24h previousSecret grace period', async () => {
    const prisma = {
      webhookEndpoint: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'wh-1',
          storeId: 'store-1',
          url: 'https://hooks.example/test',
          secret: 'old-webhook-secret',
        }),
        update: jest.fn(({ data }: { data: Record<string, unknown> }) =>
          Promise.resolve({ id: 'wh-1', storeId: 'store-1', ...data }),
        ),
      },
    };
    const webhooks = new WebhooksService(prisma as unknown as PrismaService);
    const rotated = await webhooks.rotateSecret('wh-1');

    expect(rotated.secret).not.toBe('old-webhook-secret');
    expect(rotated.previousSecretExpiresAt).toBeInstanceOf(Date);
    expect(prisma.webhookEndpoint.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'wh-1' },
        data: expect.objectContaining({
          previousSecret: 'old-webhook-secret',
        }) as unknown,
      }),
    );

    prisma.webhookEndpoint.findUnique.mockResolvedValueOnce(null);
    await expect(webhooks.rotateSecret('missing')).rejects.toThrow('not found');

    // Exercise ApiKeysController delegation
    const apiKeysService = {
      findAll: jest.fn().mockResolvedValue([]),
      create: jest.fn().mockResolvedValue({ id: 'k1' }),
      rotate: jest.fn().mockResolvedValue({ id: 'k2' }),
      revoke: jest.fn().mockResolvedValue({ id: 'k1' }),
    };
    const controller = new ApiKeysController(
      apiKeysService as unknown as ApiKeysService,
    );
    const owner = {
      userId: 'owner-1',
      email: 'o@local',
      role: 'OWNER',
      storeId: 'store-1',
      branchId: null,
    };
    await expect(controller.findAll({}, owner)).resolves.toEqual([]);
    await expect(
      controller.create(
        { storeId: 'store-1', name: 'K', scopes: ['orders:read'] },
        owner,
      ),
    ).resolves.toEqual({ id: 'k1' });
    await expect(controller.rotate('k1', {}, owner)).resolves.toEqual({
      id: 'k2',
    });
    await expect(controller.revoke('k1', owner)).resolves.toEqual({ id: 'k1' });
  });
});
