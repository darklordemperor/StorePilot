import {
  BadRequestException,
  Injectable,
  OnModuleInit,
  ServiceUnavailableException,
} from '@nestjs/common';
import * as bcrypt from 'bcryptjs';
import { createHash, randomBytes } from 'node:crypto';
import { JobQueueService } from '../common/scale/job-queue.service';
import { resolveSmtpConfig, sendEmail } from '../notifications/smtp-client';
import { PrismaService } from '../prisma/prisma.service';
import { ResetPasswordDto } from './dto/password-reset.dto';
import { clearSignInAttempts } from './sign-in-attempts';

const RESET_EMAIL_JOB = 'password-reset.email';
const TOKEN_TTL_MINUTES = 30;

const sha256 = (value: string) =>
  createHash('sha256').update(value).digest('hex');

@Injectable()
export class PasswordResetService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jobQueue: JobQueueService,
  ) {}

  onModuleInit() {
    this.jobQueue.register<{ email: string }>(RESET_EMAIL_JOB, ({ email }) =>
      this.sendResetEmail(email),
    );
  }

  /**
   * Always queues a job, and the job looks the account up. The reply and its
   * timing are then the same whether or not the address has an account.
   */
  async requestReset(email: string) {
    if (!resolveSmtpConfig()) {
      throw new ServiceUnavailableException({
        code: 'EMAIL_NOT_CONFIGURED',
        message: 'This server cannot send email. Ask an owner for a password',
      });
    }
    // One email per address per minute.
    const minute = Math.floor(Date.now() / 60_000);
    await this.jobQueue.enqueue(
      RESET_EMAIL_JOB,
      { email },
      {
        dedupeKey: `${RESET_EMAIL_JOB}:${sha256(email)}:${minute}`,
        backoffMs: 5_000,
      },
    );
    return { success: true };
  }

  /** Creates the token here, so it is never stored in the job queue. */
  async sendResetEmail(email: string) {
    const config = resolveSmtpConfig();
    if (!config) throw new Error('SMTP_HOST is not set');
    const user = await this.prisma.user.findUnique({
      where: { email },
      select: { id: true, isBanned: true },
    });
    if (!user || user.isBanned) return;

    const token = randomBytes(32).toString('base64url');
    const saved = {
      tokenHash: sha256(token),
      expiresAt: new Date(Date.now() + TOKEN_TTL_MINUTES * 60_000),
    };
    await this.prisma.passwordResetToken.upsert({
      where: { userId: user.id },
      create: { userId: user.id, ...saved },
      update: saved,
    });

    const origin = process.env.FRONTEND_ORIGIN ?? 'http://localhost:3000';
    // Browsers do not send the part after # to servers, so it stays out of logs.
    const link = `${origin.replace(/\/+$/, '')}/reset-password#token=${token}`;
    await sendEmail(config, {
      to: [email],
      subject: 'StorePilot: ตั้งรหัสผ่านใหม่ / Reset your password',
      text: [
        `เปิดลิงก์นี้ภายใน ${TOKEN_TTL_MINUTES} นาทีเพื่อตั้งรหัสผ่านใหม่ ลิงก์ใช้ได้ครั้งเดียว`,
        `Open this link within ${TOKEN_TTL_MINUTES} minutes to set a new password. It works once.`,
        '',
        link,
        '',
        'หากคุณไม่ได้ขอ ไม่ต้องทำอะไร รหัสผ่านเดิมยังใช้ได้',
        'If you did not ask for this, do nothing. Your password has not changed.',
        '',
      ].join('\n'),
    });
  }

  /** Does not sign the user in, so two-factor accounts still need their code. */
  async resetPassword({ token, newPassword }: ResetPasswordDto) {
    const usable = {
      tokenHash: sha256(token),
      expiresAt: { gt: new Date() },
      user: { isBanned: false },
    };
    const reset = await this.prisma.passwordResetToken.findFirst({
      where: usable,
      select: { userId: true },
    });
    if (!reset) throw invalidLink();

    const passwordHash = await bcrypt.hash(newPassword, 12);
    await this.prisma.$transaction(async (tx) => {
      // Deleting the token lets only one of two simultaneous requests through.
      const { count } = await tx.passwordResetToken.deleteMany({
        where: usable,
      });
      if (count === 0) throw invalidLink();
      const { email } = await tx.user.update({
        where: { id: reset.userId },
        data: { passwordHash },
        select: { email: true },
      });
      await clearSignInAttempts(tx, email);
      await tx.refreshToken.updateMany({
        where: { userId: reset.userId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
    });
    return { success: true };
  }
}

function invalidLink() {
  return new BadRequestException({
    code: 'RESET_LINK_INVALID',
    message: 'This reset link has expired or was already used',
  });
}
