import { BadRequestException, Injectable, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { createHash, createHmac } from 'node:crypto';
import { JobQueueService } from '../common/scale/job-queue.service';
import { resolveSmtpConfig, sendEmail } from '../notifications/smtp-client';
import { PrismaService } from '../prisma/prisma.service';
import { frontendLink } from './frontend-link';
import { resolveJwtKeyring } from './jwt-keyring';

const CONFIRM_EMAIL_JOB = 'email-confirmation.email';
const LINK_HOURS = 24;

@Injectable()
export class EmailConfirmationService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jobQueue: JobQueueService,
    private readonly jwtService: JwtService,
    private readonly config: ConfigService,
  ) {}

  onModuleInit() {
    this.jobQueue.register<{ email: string }>(CONFIRM_EMAIL_JOB, ({ email }) =>
      this.sendConfirmationEmail(email),
    );
  }

  /** Without a mail server nobody could confirm, so nobody has to. */
  isRequired() {
    return Boolean(resolveSmtpConfig());
  }

  /** The reply is the same whether or not the address has an account. */
  async request(email: string) {
    if (this.isRequired()) {
      // One email per address per minute.
      const minute = Math.floor(Date.now() / 60_000);
      const address = createHash('sha256').update(email).digest('hex');
      await this.jobQueue.enqueue(
        CONFIRM_EMAIL_JOB,
        { email },
        {
          dedupeKey: `${CONFIRM_EMAIL_JOB}:${address}:${minute}`,
          backoffMs: 5_000,
        },
      );
    }
    return { success: true };
  }

  /** Creates the link here, so it is never stored in the job queue. */
  async sendConfirmationEmail(email: string) {
    const config = resolveSmtpConfig();
    if (!config) throw new Error('SMTP_HOST is not set');
    const user = await this.prisma.user.findUnique({
      where: { email },
      select: { id: true, isBanned: true, emailConfirmationPending: true },
    });
    if (!user?.emailConfirmationPending || user.isBanned) return;

    const token = await this.jwtService.signAsync(
      { sub: user.id, email },
      { secret: this.secret(), expiresIn: `${LINK_HOURS}h` },
    );
    await sendEmail(config, {
      to: [email],
      subject: 'StorePilot: ยืนยันอีเมลของคุณ / Confirm your email',
      text: [
        `เปิดลิงก์นี้ภายใน ${LINK_HOURS} ชั่วโมงเพื่อยืนยันอีเมลและเริ่มใช้บัญชี`,
        `Open this link within ${LINK_HOURS} hours to confirm your email and start using your account.`,
        '',
        frontendLink('/confirm-email', token),
        '',
        'หากคุณไม่ได้สมัคร อย่าเปิดลิงก์นี้ บัญชีจะใช้ไม่ได้จนกว่าจะยืนยัน',
        'If you did not sign up, do not open it. The account stays unusable until it is confirmed.',
        '',
      ].join('\n'),
    });
  }

  async confirm(token: string) {
    const claims = await this.jwtService
      .verifyAsync<{ sub: string; email: string }>(token, {
        secret: this.secret(),
      })
      .catch(() => null);
    // The address is part of the link, so it stops working when that changes.
    const { count } = claims
      ? await this.prisma.user.updateMany({
          where: { id: claims.sub, email: claims.email, isBanned: false },
          data: { emailConfirmationPending: false },
        })
      : { count: 0 };
    if (count === 0) {
      throw new BadRequestException({
        code: 'CONFIRMATION_LINK_INVALID',
        message: 'This confirmation link has expired or is not valid',
      });
    }
    return { success: true };
  }

  /** A key of its own, so these links never work as access tokens. */
  private secret() {
    const { active } = resolveJwtKeyring(
      this.config.get<string>('JWT_KEYS'),
      this.config.get<string>('JWT_SECRET'),
    );
    return createHmac('sha256', active.secret)
      .update('email-confirmation')
      .digest('hex');
  }
}
