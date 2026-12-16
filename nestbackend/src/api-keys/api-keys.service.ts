import { createHash, randomBytes } from 'node:crypto';
import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { CurrentUser } from '../auth/current-user.decorator';
import {
  PaginationQueryDto,
  resolvePaginationSkip,
} from '../common/dto/pagination-query.dto';
import {
  assertStoreAccess,
  resolveTenantStoreId,
} from '../common/tenant-scope';
import { PrismaService } from '../prisma/prisma.service';
import { CreateApiKeyDto, RotateApiKeyDto } from './dto/api-key.dto';

const API_KEY_PUBLIC_SELECT = {
  id: true,
  storeId: true,
  name: true,
  keyPrefix: true,
  scopes: true,
  lastUsedAt: true,
  expiresAt: true,
  revokedAt: true,
  createdById: true,
  createdAt: true,
  updatedAt: true,
} as const;

export function hashApiKey(rawKey: string): string {
  return createHash('sha256').update(rawKey).digest('hex');
}

export function generateApiKeyPair(): {
  plaintext: string;
  keyPrefix: string;
  keyHash: string;
} {
  const prefix = `sp_live_${randomBytes(4).toString('hex')}`;
  const secret = randomBytes(24).toString('hex');
  const plaintext = `${prefix}_${secret}`;
  return {
    plaintext,
    keyPrefix: prefix,
    keyHash: hashApiKey(plaintext),
  };
}

@Injectable()
export class ApiKeysService {
  constructor(private readonly prisma: PrismaService) {}

  findAll(query: PaginationQueryDto, user?: CurrentUser) {
    const storeId = resolveTenantStoreId(user, query.storeId);
    return this.prisma.apiKey.findMany({
      where: { storeId },
      select: API_KEY_PUBLIC_SELECT,
      orderBy: { createdAt: 'desc' },
      skip: resolvePaginationSkip(query),
      take: query.limit ?? 50,
    });
  }

  async create(dto: CreateApiKeyDto, user?: CurrentUser) {
    assertStoreAccess(user, dto.storeId);
    const name = dto.name.trim();
    if (!name) {
      throw new BadRequestException('API key name is required');
    }
    const scopes = Array.from(
      new Set(dto.scopes.map((s) => s.trim().toLowerCase()).filter(Boolean)),
    );
    if (!scopes.length) {
      throw new BadRequestException('At least one API key scope is required');
    }

    const { plaintext, keyPrefix, keyHash } = generateApiKeyPair();
    const expiresAt = this.resolveExpiry(dto.expiresInDays ?? 90);

    const created = await this.prisma.apiKey.create({
      data: {
        storeId: dto.storeId,
        name,
        keyPrefix,
        keyHash,
        scopes,
        expiresAt,
        createdById: user?.userId ?? null,
      },
      select: API_KEY_PUBLIC_SELECT,
    });

    return { ...created, apiKey: plaintext };
  }

  async rotate(id: string, dto: RotateApiKeyDto, user?: CurrentUser) {
    const existing = await this.prisma.apiKey.findUnique({
      where: { id },
      select: API_KEY_PUBLIC_SELECT,
    });
    if (!existing) {
      throw new NotFoundException(`API key ${id} not found`);
    }
    assertStoreAccess(user, existing.storeId);
    if (existing.revokedAt) {
      throw new BadRequestException('Cannot rotate a revoked API key');
    }

    const { plaintext, keyPrefix, keyHash } = generateApiKeyPair();
    const expiresAt = this.resolveExpiry(dto.expiresInDays ?? 90);

    const [, replacement] = await this.prisma.$transaction([
      this.prisma.apiKey.update({
        where: { id },
        data: { revokedAt: new Date() },
      }),
      this.prisma.apiKey.create({
        data: {
          storeId: existing.storeId,
          name: existing.name,
          keyPrefix,
          keyHash,
          scopes: existing.scopes,
          expiresAt,
          createdById: user?.userId ?? existing.createdById,
        },
        select: API_KEY_PUBLIC_SELECT,
      }),
    ]);

    return { ...replacement, rotatedFromId: id, apiKey: plaintext };
  }

  async revoke(id: string, user?: CurrentUser) {
    const existing = await this.prisma.apiKey.findUnique({
      where: { id },
      select: { id: true, storeId: true, revokedAt: true },
    });
    if (!existing) {
      throw new NotFoundException(`API key ${id} not found`);
    }
    assertStoreAccess(user, existing.storeId);
    return this.prisma.apiKey.update({
      where: { id },
      data: { revokedAt: existing.revokedAt ?? new Date() },
      select: API_KEY_PUBLIC_SELECT,
    });
  }

  async verifyKey(rawKey: string) {
    const keyHash = hashApiKey(rawKey.trim());
    const found = await this.prisma.apiKey.findUnique({
      where: { keyHash },
      select: {
        id: true,
        storeId: true,
        scopes: true,
        expiresAt: true,
        revokedAt: true,
      },
    });
    if (
      !found ||
      found.revokedAt ||
      (found.expiresAt && found.expiresAt.getTime() <= Date.now())
    ) {
      return null;
    }
    await this.prisma.apiKey.update({
      where: { id: found.id },
      data: { lastUsedAt: new Date() },
    });
    return { id: found.id, storeId: found.storeId, scopes: found.scopes };
  }

  private resolveExpiry(days: number): Date {
    return new Date(Date.now() + days * 24 * 60 * 60 * 1000);
  }
}
