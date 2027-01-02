import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  UnauthorizedException,
} from '@nestjs/common';
import { compare as compareNative } from 'bcrypt';
import { randomUUID } from 'crypto';
import { Role } from '../generated/prisma/enums';
import { PrismaService } from '../prisma/prisma.service';
import { ChangePasswordDto } from './dto/change-password.dto';
import { LoginDto } from './dto/login.dto';
import { RegisterDto } from './dto/register.dto';
import { EmailConfirmationService } from './email-confirmation.service';
import { verifySecondFactor } from './recovery-codes';
import { claimSignInAttempt, finishSignIn } from './sign-in-attempts';
import * as bcrypt from 'bcryptjs';
import { PUBLIC_USER_SELECT } from '../common/constants/prisma-selects';
import { AuthSessions } from './auth-sessions';
/** A password hash that matches nothing, with the same cost as real ones. */
const UNKNOWN_USER_HASH = bcrypt.hashSync(randomUUID(), 12);

// Native async bcrypt runs in libuv's worker pool. Preserve bcryptjs support
// for legacy prefixes (including $2y$) without rewriting stored hashes.
function verifyPassword(password: string, hash: string) {
  return hash.startsWith('$2b$') || hash.startsWith('$2a$')
    ? compareNative(password, hash)
    : bcrypt.compare(password, hash);
}
export class AuthCredentials {
  constructor(
    private readonly prisma: PrismaService,
    private readonly emailConfirmation: EmailConfirmationService,
    private readonly sessions: AuthSessions,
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
    return this.sessions.createAuthResponse(user);
  }

  async login(loginDto: LoginDto) {
    await claimSignInAttempt(this.prisma, loginDto.email);
    const user = await this.prisma.user.findUnique({
      where: { email: loginDto.email },
      select: {
        ...PUBLIC_USER_SELECT,
        passwordHash: true,
        emailConfirmationPending: true,
        totpSecret: true,
      },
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

    await finishSignIn(
      this.prisma,
      user.email,
      user.id,
      this.sessions.revocationCutoff(),
    );
    return this.sessions.createAuthResponse(user);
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

    await this.sessions.logoutAll(userId);
    await this.prisma.passwordResetToken.deleteMany({ where: { userId } });

    return this.sessions.createAuthResponse(updated);
  }
}
