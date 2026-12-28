import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcryptjs';
import { compare as compareNative } from 'bcrypt';
import { createHash, randomBytes, randomUUID } from 'crypto';
import { PUBLIC_USER_SELECT } from '../common/constants/prisma-selects';
import {
  deleteReplacedImage,
  saveImageReference,
} from '../common/image-upload.util';
import type { Prisma } from '../generated/prisma/client';
import { Role } from '../generated/prisma/enums';
import { PrismaService } from '../prisma/prisma.service';
import { ChangePasswordDto } from './dto/change-password.dto';
import { LoginDto } from './dto/login.dto';
import { RefreshTokenDto } from './dto/refresh-token.dto';
import { RegisterDto } from './dto/register.dto';
import { UpdateProfileDto } from './dto/update-profile.dto';
import { EmailConfirmationService } from './email-confirmation.service';
import { JwtPayload } from './jwt.strategy';
import { lockUserSessions } from './lock-user-sessions';
import { createRecoveryCodes, verifySecondFactor } from './recovery-codes';
import { claimSignInAttempt, clearSignInAttempts } from './sign-in-attempts';
import {
  buildOtpAuthUri,
  generateTotpSecret,
  verifyTotpCode,
} from './totp.util';

type AuthUserRecord = {
  id: string;
  email: string;
  passwordHash: string;
  name: string | null;
  avatarUrl?: string | null;
  totpSecret?: string | null;
  totpEnabled?: boolean;
  emailConfirmationPending?: boolean;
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

/** A password hash that matches nothing, with the same cost as real ones. */
const UNKNOWN_USER_HASH = bcrypt.hashSync(randomUUID(), 12);

// Native async bcrypt runs in libuv's worker pool. Preserve bcryptjs support
// for legacy prefixes (including $2y$) without rewriting stored hashes.
function verifyPassword(password: string, hash: string) {
  return hash.startsWith('$2b$') || hash.startsWith('$2a$')
    ? compareNative(password, hash)
    : bcrypt.compare(password, hash);
}

@Injectable()
export class AuthService {
  private readonly accessTokenTtl = '15m';
  private readonly refreshTokenDays = 7;

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwtService: JwtService,
    private readonly emailConfirmation: EmailConfirmationService,
  ) {}

  async register(registerDto: RegisterDto) {
    const existingUser = await this.prisma.user.findUnique({
      where: { email: registerDto.email },
    });

    if (existingUser) {
      throw new ConflictException('Email is already registered');
    }

    const passwordHash = await bcrypt.hash(registerDto.password, 12);
    const emailConfirmationPending = this.emailConfirmation.isRequired();
    const user = await this.prisma.user.create({
      data: {
        email: registerDto.email,
        passwordHash,
        name: registerDto.name,
        role: Role.STAFF,
        emailConfirmationPending,
      },
    });

    if (emailConfirmationPending) {
      await this.emailConfirmation.request(user.email);
      return { confirmationRequired: true as const };
    }
    return this.createAuthResponse(user);
  }

  async login(loginDto: LoginDto) {
    await claimSignInAttempt(this.prisma, loginDto.email);
    const user = await this.prisma.user.findUnique({
      where: { email: loginDto.email },
    });

    // Unknown addresses take as long as known ones, so timing tells nothing.
    const isPasswordValid = await verifyPassword(
      loginDto.password,
      user?.passwordHash ?? UNKNOWN_USER_HASH,
    );

    if (!user || !isPasswordValid) {
      throw new UnauthorizedException('Invalid email or password');
    }

    if (user.isBanned) {
      throw new UnauthorizedException('Your account is banned');
    }

    if (user.emailConfirmationPending && this.emailConfirmation.isRequired()) {
      throw new ForbiddenException({
        code: 'EMAIL_NOT_CONFIRMED',
        message: 'Open the link in the confirmation email before signing in',
      });
    }

    if (user.totpEnabled && user.totpSecret) {
      if (!loginDto.totpCode?.trim()) {
        throw new UnauthorizedException(
          'Two-factor authentication code required',
        );
      }
      const { id, totpSecret } = user;
      if (
        !(await verifySecondFactor(
          this.prisma,
          { id, totpSecret },
          loginDto.totpCode,
        ))
      ) {
        throw new UnauthorizedException(
          'Invalid two-factor authentication code',
        );
      }
    }

    await clearSignInAttempts(this.prisma, user.email);
    await this.pruneExpiredRefreshTokens(user.id);
    return this.createAuthResponse(user);
  }

  async setupTotp(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, email: true, totpEnabled: true },
    });
    if (!user) {
      throw new UnauthorizedException('User not found');
    }
    if (user.totpEnabled) {
      // Otherwise a stolen session could switch 2FA off without a code.
      throw new BadRequestException('Turn off 2FA before setting it up again');
    }
    const secret = generateTotpSecret();
    await this.prisma.user.update({
      where: { id: userId },
      data: { totpSecret: secret, totpEnabled: false },
    });
    return {
      secret,
      otpauthUri: buildOtpAuthUri(user.email, secret),
      totpEnabled: false,
    };
  }

  async enableTotp(userId: string, code: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, totpSecret: true },
    });
    if (!user?.totpSecret) {
      throw new BadRequestException('2FA setup has not been initiated');
    }
    if (!verifyTotpCode(user.totpSecret, code)) {
      throw new BadRequestException('Invalid two-factor authentication code');
    }
    const { codes, hashes } = createRecoveryCodes();
    await this.prisma.user.update({
      where: { id: userId },
      data: { totpEnabled: true, totpRecoveryHashes: hashes },
    });
    return { totpEnabled: true, recoveryCodes: codes };
  }

  async countRecoveryCodes(userId: string) {
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: { totpRecoveryHashes: true },
    });
    return { remaining: user.totpRecoveryHashes.length };
  }

  /** Replaces every recovery code. They are only shown now. */
  async replaceRecoveryCodes(userId: string, code: string) {
    await this.requireSecondFactor(userId, code);
    const { codes, hashes } = createRecoveryCodes();
    await this.prisma.user.update({
      where: { id: userId },
      data: { totpRecoveryHashes: hashes },
    });
    return { recoveryCodes: codes };
  }

  async disableTotp(userId: string, code: string) {
    await this.requireSecondFactor(userId, code);
    await this.prisma.user.update({
      where: { id: userId },
      data: { totpEnabled: false, totpSecret: null, totpRecoveryHashes: [] },
    });
    return { totpEnabled: false };
  }

  private async requireSecondFactor(userId: string, code: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, totpSecret: true, totpEnabled: true },
    });
    if (!user?.totpEnabled || !user.totpSecret) {
      throw new BadRequestException('2FA is not currently enabled');
    }
    const { id, totpSecret } = user;
    if (!(await verifySecondFactor(this.prisma, { id, totpSecret }, code))) {
      throw new BadRequestException('Invalid two-factor authentication code');
    }
  }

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
      include: { user: true },
    });
    if (!token) return null;

    if (token.revokedAt) {
      if (await this.wasJustReplaced(tx, token)) {
        return this.createAuthResponse(token.user, token.familyId, tx);
      }
      await tx.refreshToken.updateMany({
        where: { familyId: token.familyId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      return null;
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

  async changePassword(userId: string, dto: ChangePasswordDto) {
    if (dto.currentPassword === dto.newPassword) {
      throw new BadRequestException(
        'New password must be different from your current password',
      );
    }

    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
    });

    const isPasswordValid = await verifyPassword(
      dto.currentPassword,
      user.passwordHash,
    );
    if (!isPasswordValid) {
      throw new UnauthorizedException('Current password is incorrect');
    }

    const passwordHash = await bcrypt.hash(dto.newPassword, 12);
    const updated = await this.prisma.user.update({
      where: { id: userId },
      data: { passwordHash },
    });

    await this.endSessions(userId);
    await this.prisma.passwordResetToken.deleteMany({ where: { userId } });

    return this.createAuthResponse(updated);
  }

  async getProfile(userId: string) {
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: PUBLIC_USER_SELECT,
    });

    return user;
  }

  async updateProfile(userId: string, dto: UpdateProfileDto) {
    const data: { name?: string | null; avatarUrl?: string | null } = {};
    if (dto.name !== undefined) {
      const trimmed = dto.name.trim();
      data.name = trimmed.length > 0 ? trimmed : null;
    }
    if (dto.avatarUrl !== undefined) {
      if (dto.avatarUrl === null || dto.avatarUrl.trim() === '') {
        data.avatarUrl = null;
      } else {
        const trimmedUrl = dto.avatarUrl.trim();
        const isSafeUrl =
          /^https:\/\/[^\s]+$/i.test(trimmedUrl) ||
          /^\/api\/auth\/avatars\/[a-zA-Z0-9_-]+\.(png|jpg|webp)$/.test(
            trimmedUrl,
          );
        if (!isSafeUrl) {
          throw new BadRequestException(
            'Profile image URL must be an https:// URL or uploaded avatar path',
          );
        }
        data.avatarUrl = trimmedUrl;
      }
    }

    return this.saveProfile(userId, data);
  }

  async uploadAvatar(userId: string, dataUrl: string) {
    return saveImageReference(
      {
        id: userId,
        dataUrl,
        subdir: 'avatars',
        publicPrefix: '/api/auth/avatars',
        label: 'Profile image',
      },
      (avatarUrl) => this.saveProfile(userId, { avatarUrl }),
      (avatarUrl) => this.prisma.user.count({ where: { avatarUrl } }),
    );
  }

  private async saveProfile(
    userId: string,
    data: { name?: string | null; avatarUrl?: string | null },
  ) {
    const previous =
      data.avatarUrl === undefined
        ? null
        : await this.prisma.user.findUnique({
            where: { id: userId },
            select: { avatarUrl: true },
          });
    const user = await this.prisma.user.update({
      where: { id: userId },
      data,
      select: PUBLIC_USER_SELECT,
    });
    await deleteReplacedImage({
      id: userId,
      previousUrl: previous?.avatarUrl,
      currentUrl: user.avatarUrl,
      subdir: 'avatars',
      publicPrefix: '/api/auth/avatars',
      countUses: (avatarUrl) =>
        this.prisma.user.count({ where: { avatarUrl } }),
    });
    return user;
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

  private async pruneExpiredRefreshTokens(userId: string) {
    const deleteMany = (
      this.prisma.refreshToken as {
        deleteMany?: (args: unknown) => Promise<unknown>;
      }
    ).deleteMany;
    if (typeof deleteMany !== 'function') return;
    const cutoff = new Date();
    cutoff.setDate(cutoff.getDate() - this.refreshTokenDays);
    await deleteMany({
      where: {
        userId,
        OR: [{ expiresAt: { lt: new Date() } }, { revokedAt: { lt: cutoff } }],
      },
    });
  }

  private async createAuthResponse(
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
