import {
  BadRequestException,
  ConflictException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcryptjs';
import { createHash, randomBytes, randomUUID } from 'crypto';
import { PUBLIC_USER_SELECT } from '../common/constants/prisma-selects';
import {
  deleteReplacedImage,
  validateAndStoreImage,
} from '../common/image-upload.util';
import { Role } from '../generated/prisma/enums';
import { PrismaService } from '../prisma/prisma.service';
import { ChangePasswordDto } from './dto/change-password.dto';
import { LoginDto } from './dto/login.dto';
import { RefreshTokenDto } from './dto/refresh-token.dto';
import { RegisterDto } from './dto/register.dto';
import { UpdateProfileDto } from './dto/update-profile.dto';
import { JwtPayload } from './jwt.strategy';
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

/** A password hash that matches nothing, with the same cost as real ones. */
const UNKNOWN_USER_HASH = bcrypt.hashSync(randomUUID(), 12);

@Injectable()
export class AuthService {
  private readonly accessTokenTtl = '15m';
  private readonly refreshTokenDays = 7;

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwtService: JwtService,
  ) {}

  async register(registerDto: RegisterDto) {
    const existingUser = await this.prisma.user.findUnique({
      where: { email: registerDto.email },
    });

    if (existingUser) {
      throw new ConflictException('Email is already registered');
    }

    const passwordHash = await bcrypt.hash(registerDto.password, 12);
    const user = await this.prisma.user.create({
      data: {
        email: registerDto.email,
        passwordHash,
        name: registerDto.name,
        role: Role.STAFF,
      },
    });

    return this.createAuthResponse(user);
  }

  async login(loginDto: LoginDto) {
    await claimSignInAttempt(this.prisma, loginDto.email);
    const user = await this.prisma.user.findUnique({
      where: { email: loginDto.email },
    });

    // Unknown addresses take as long as known ones, so timing tells nothing.
    const isPasswordValid = await bcrypt.compare(
      loginDto.password,
      user?.passwordHash ?? UNKNOWN_USER_HASH,
    );

    if (!user || !isPasswordValid) {
      throw new UnauthorizedException('Invalid email or password');
    }

    if (user.isBanned) {
      throw new UnauthorizedException('Your account is banned');
    }

    if (user.totpEnabled && user.totpSecret) {
      if (!loginDto.totpCode?.trim()) {
        throw new UnauthorizedException(
          'Two-factor authentication code required',
        );
      }
      if (!verifyTotpCode(user.totpSecret, loginDto.totpCode)) {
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
    await this.prisma.user.update({
      where: { id: userId },
      data: { totpEnabled: true },
    });
    return { totpEnabled: true };
  }

  async disableTotp(userId: string, code: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, totpSecret: true, totpEnabled: true },
    });
    if (!user?.totpEnabled || !user.totpSecret) {
      throw new BadRequestException('2FA is not currently enabled');
    }
    if (!verifyTotpCode(user.totpSecret, code)) {
      throw new BadRequestException('Invalid two-factor authentication code');
    }
    await this.prisma.user.update({
      where: { id: userId },
      data: { totpEnabled: false, totpSecret: null },
    });
    return { totpEnabled: false };
  }

  async refresh(refreshTokenDto: RefreshTokenDto) {
    if (!refreshTokenDto.refreshToken) {
      throw new UnauthorizedException('Invalid refresh token');
    }

    const tokenHash = this.hashRefreshToken(refreshTokenDto.refreshToken);
    const storedToken = await this.prisma.refreshToken.findFirst({
      where: { tokenHash },
      include: { user: true },
    });

    if (!storedToken) {
      throw new UnauthorizedException('Invalid refresh token');
    }

    if (storedToken.revokedAt) {
      if (storedToken.familyId) {
        await this.prisma.refreshToken.updateMany({
          where: { familyId: storedToken.familyId, revokedAt: null },
          data: { revokedAt: new Date() },
        });
      }
      throw new UnauthorizedException('Invalid refresh token');
    }

    if (storedToken.expiresAt <= new Date()) {
      throw new UnauthorizedException('Invalid refresh token');
    }

    await this.prisma.refreshToken.update({
      where: { id: storedToken.id },
      data: { revokedAt: new Date() },
    });

    if (storedToken.user.isBanned) {
      throw new UnauthorizedException('Your account is banned');
    }

    await this.pruneExpiredRefreshTokens(storedToken.user.id);
    return this.createAuthResponse(storedToken.user, storedToken.familyId);
  }

  async logout(refreshTokenDto: RefreshTokenDto) {
    if (!refreshTokenDto.refreshToken) {
      return { success: true };
    }

    const tokenHash = this.hashRefreshToken(refreshTokenDto.refreshToken);

    await this.prisma.refreshToken.updateMany({
      where: { tokenHash, revokedAt: null },
      data: { revokedAt: new Date() },
    });

    return { success: true };
  }

  async logoutAll(userId: string) {
    await this.prisma.refreshToken.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });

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

    const isPasswordValid = await bcrypt.compare(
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

    await this.prisma.refreshToken.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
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
    const storedUrl = await validateAndStoreImage({
      id: userId,
      dataUrl,
      subdir: 'avatars',
      publicPrefix: '/api/auth/avatars',
      label: 'Profile image',
    });

    return this.saveProfile(userId, { avatarUrl: storedUrl });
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
    await this.prisma.refreshToken.updateMany({
      where: { userId, familyId: existing.familyId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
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

  private async createAuthResponse(user: AuthUserRecord, familyId?: string) {
    const accessToken = await this.signAccessToken(user);
    const refreshToken = this.createRefreshToken();
    const refreshTokenHash = this.hashRefreshToken(refreshToken);
    const expiresAt = new Date();
    expiresAt.setDate(expiresAt.getDate() + this.refreshTokenDays);

    await this.prisma.refreshToken.create({
      data: {
        familyId: familyId ?? randomUUID(),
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

  private signAccessToken(user: AuthUserRecord) {
    const payload: JwtPayload = {
      sub: user.id,
      email: user.email,
      role: user.role,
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
