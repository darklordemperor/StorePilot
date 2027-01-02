import { UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { createHash, randomBytes, randomUUID } from 'crypto';
import type { Prisma } from '../generated/prisma/client';
import { Role } from '../generated/prisma/enums';
import { PUBLIC_USER_SELECT } from '../common/constants/prisma-selects';
import { PrismaService } from '../prisma/prisma.service';
import { RefreshTokenDto } from './dto/refresh-token.dto';
import { JwtPayload } from './jwt.strategy';
import { lockUserSessions } from './lock-user-sessions';

type AuthUserRecord = {
  id: string;
  email: string;
  name: string | null;
  avatarUrl?: string | null;
  totpEnabled?: boolean;
  role: Role;
  isBanned: boolean;
  storeId?: string | null;
  branchId?: string | null;
  createdAt: Date;
};

type PublicUser = Pick<
  AuthUserRecord,
  | 'id'
  | 'email'
  | 'name'
  | 'avatarUrl'
  | 'totpEnabled'
  | 'role'
  | 'isBanned'
  | 'storeId'
  | 'branchId'
  | 'createdAt'
>;

const REPLACED_TOKEN_GRACE_MS = 30_000;
export class AuthSessions {
  private readonly accessTokenTtl = '15m';
  private readonly refreshTokenDays = 7;
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwtService: JwtService,
  ) {}
  async refresh(refreshTokenDto: RefreshTokenDto) {
    if (!refreshTokenDto.refreshToken) {
      throw new UnauthorizedException('Invalid refresh token');
    }

    const tokenHash = this.hashRefreshToken(refreshTokenDto.refreshToken);
    const owner = await this.prisma.refreshToken.findFirst({
      where: { tokenHash },
      select: { userId: true },
    });
    if (!owner) {
      throw new UnauthorizedException('Invalid refresh token');
    }

    const session = await this.prisma.$transaction(async (tx) => {
      await lockUserSessions(tx, owner.userId);
      return this.replaceToken(tx, tokenHash);
    });
    if (!session) {
      throw new UnauthorizedException('Invalid refresh token');
    }

    await this.pruneExpiredRefreshTokens(owner.userId);
    return session;
  }

  /** Returns null when the token is refused, so that ending its session is saved. */
  private async replaceToken(tx: Prisma.TransactionClient, tokenHash: string) {
    const token = await tx.refreshToken.findFirst({
      where: { tokenHash },
      select: {
        id: true,
        familyId: true,
        revokedAt: true,
        expiresAt: true,
        user: { select: PUBLIC_USER_SELECT },
      },
    });
    if (!token) return null;

    if (token.revokedAt) {
      const overlap = await this.wasJustReplaced(tx, token);
      if (overlap && token.expiresAt <= new Date()) return null;
      // The user lock spans the family update and successor insert. An
      // overlapping tab advances the same chain instead of forking it.
      await tx.refreshToken.updateMany({
        where: { familyId: token.familyId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      if (!overlap) return null;
      return this.createAuthResponse(token.user, token.familyId, tx);
    }
    if (token.expiresAt <= new Date()) return null;
    if (token.user.isBanned) {
      throw new UnauthorizedException('Your account is banned');
    }

    await tx.refreshToken.update({
      where: { id: token.id },
      data: { revokedAt: new Date() },
    });
    return this.createAuthResponse(token.user, token.familyId, tx);
  }

  private endSessions(userId: string, familyId?: string) {
    return this.prisma.$transaction(async (tx) => {
      await lockUserSessions(tx, userId);
      await tx.refreshToken.updateMany({
        where: { userId, familyId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
    });
  }

  /**
   * Tabs share one cookie, so two that open together send the same token, and
   * a page that reloads early never saves its new one. Both are allowed for a
   * moment. Signing out or a new password ends every token of the session, and
   * then this does not apply.
   */
  private async wasJustReplaced(
    tx: Prisma.TransactionClient,
    token: {
      familyId: string;
      revokedAt: Date | null;
      user: { isBanned: boolean };
    },
  ) {
    const replacedMs = Date.now() - (token.revokedAt?.getTime() ?? 0);
    if (replacedMs > REPLACED_TOKEN_GRACE_MS || token.user.isBanned) {
      return false;
    }
    const current = await tx.refreshToken.findFirst({
      where: {
        familyId: token.familyId,
        revokedAt: null,
        expiresAt: { gt: new Date() },
      },
      select: { id: true },
    });
    return current !== null;
  }

  async logout(refreshTokenDto: RefreshTokenDto) {
    if (!refreshTokenDto.refreshToken) {
      return { success: true };
    }

    const tokenHash = this.hashRefreshToken(refreshTokenDto.refreshToken);
    const session = await this.prisma.refreshToken.findFirst({
      where: { tokenHash },
      select: { userId: true, familyId: true },
    });
    if (session) await this.endSessions(session.userId, session.familyId);

    return { success: true };
  }

  async logoutAll(userId: string) {
    await this.endSessions(userId);

    return { success: true };
  }

  async listSessions(userId: string) {
    return this.prisma.refreshToken.findMany({
      where: {
        userId,
        revokedAt: null,
        expiresAt: { gt: new Date() },
      },
      distinct: ['familyId'],
      select: {
        id: true,
        familyId: true,
        createdAt: true,
        expiresAt: true,
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async revokeSession(userId: string, sessionId: string) {
    const existing = await this.prisma.refreshToken.findFirst({
      where: { id: sessionId, userId, revokedAt: null },
      select: { id: true, familyId: true },
    });
    if (!existing) {
      throw new UnauthorizedException('Active session not found');
    }
    await this.endSessions(userId, existing.familyId);
    return { message: 'Session revoked' };
  }

  revocationCutoff() {
    const cutoff = new Date();
    cutoff.setDate(cutoff.getDate() - this.refreshTokenDays);
    return cutoff;
  }

  async pruneExpiredRefreshTokens(userId: string) {
    const deleteMany = (
      this.prisma.refreshToken as {
        deleteMany?: (args: unknown) => Promise<unknown>;
      }
    ).deleteMany;
    if (typeof deleteMany !== 'function') return;
    const cutoff = this.revocationCutoff();
    await deleteMany({
      where: {
        userId,
        OR: [{ expiresAt: { lt: new Date() } }, { revokedAt: { lt: cutoff } }],
      },
    });
  }

  async createAuthResponse(
    user: AuthUserRecord,
    familyId: string = randomUUID(),
    db: Prisma.TransactionClient = this.prisma,
  ) {
    const accessToken = await this.signAccessToken(user, familyId);
    const refreshToken = this.createRefreshToken();
    const refreshTokenHash = this.hashRefreshToken(refreshToken);
    const expiresAt = new Date();
    expiresAt.setDate(expiresAt.getDate() + this.refreshTokenDays);

    await db.refreshToken.create({
      data: {
        familyId,
        tokenHash: refreshTokenHash,
        expiresAt,
        userId: user.id,
      },
    });

    return {
      accessToken,
      refreshToken,
      user: this.toPublicUser(user),
    };
  }

  private signAccessToken(user: AuthUserRecord, sessionId: string) {
    const payload: JwtPayload = {
      sub: user.id,
      email: user.email,
      role: user.role,
      sid: sessionId,
    };

    return this.jwtService.signAsync(payload, {
      expiresIn: this.accessTokenTtl,
    });
  }

  private createRefreshToken() {
    return randomBytes(48).toString('base64url');
  }

  private hashRefreshToken(refreshToken: string) {
    return createHash('sha256').update(refreshToken).digest('hex');
  }

  private toPublicUser(user: AuthUserRecord): PublicUser {
    return {
      id: user.id,
      email: user.email,
      name: user.name,
      avatarUrl: user.avatarUrl ?? null,
      totpEnabled: Boolean(user.totpEnabled),
      role: user.role,
      isBanned: user.isBanned,
      storeId: user.storeId ?? null,
      branchId: user.branchId ?? null,
      createdAt: user.createdAt,
    };
  }
}
