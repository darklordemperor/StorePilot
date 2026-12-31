import { BadRequestException, UnauthorizedException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { createRecoveryCodes, verifySecondFactor } from './recovery-codes';
import {
  buildOtpAuthUri,
  generateTotpSecret,
  verifyTotpCode,
} from './totp.util';

export class AuthFactors {
  constructor(private readonly prisma: PrismaService) {}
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
}
