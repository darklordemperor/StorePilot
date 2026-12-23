import type { JobQueueService } from '../common/scale/job-queue.service';
import { sendEmail } from '../notifications/smtp-client';
import type { PrismaService } from '../prisma/prisma.service';
import { PasswordResetService } from './password-reset.service';

jest.mock('../prisma/prisma.service', () => ({
  PrismaService: class PrismaService {},
}));
jest.mock('../notifications/smtp-client', () => ({
  resolveSmtpConfig: () =>
    process.env.SMTP_HOST ? { host: process.env.SMTP_HOST } : null,
  sendEmail: jest.fn(),
}));

describe('PasswordResetService', () => {
  const tx = {
    passwordResetToken: {
      upsert: jest.fn(),
      findFirst: jest.fn(),
      deleteMany: jest.fn(),
    },
    user: { findUnique: jest.fn(), update: jest.fn() },
    refreshToken: { updateMany: jest.fn() },
  };
  const prisma = {
    ...tx,
    $transaction: (operation: (client: typeof tx) => unknown) => operation(tx),
  };
  const jobQueue = { register: jest.fn(), enqueue: jest.fn() };
  const service = new PasswordResetService(
    prisma as unknown as PrismaService,
    jobQueue as unknown as JobQueueService,
  );

  beforeEach(() => {
    jest.clearAllMocks();
    process.env.SMTP_HOST = 'mail.test';
  });
  afterAll(() => {
    delete process.env.SMTP_HOST;
  });

  it('queues the email without looking the account up or storing a token', async () => {
    await expect(service.requestReset('a@b.co')).resolves.toEqual({
      success: true,
    });
    expect(jobQueue.enqueue).toHaveBeenCalledWith(
      'password-reset.email',
      { email: 'a@b.co' },
      expect.objectContaining({
        dedupeKey: expect.not.stringContaining('a@b.co') as unknown,
      }),
    );
    expect(tx.user.findUnique).not.toHaveBeenCalled();
  });

  it('says so when the server cannot send email', async () => {
    delete process.env.SMTP_HOST;
    await expect(service.requestReset('a@b.co')).rejects.toMatchObject({
      status: 503,
      response: { code: 'EMAIL_NOT_CONFIGURED' },
    });
    await expect(service.sendResetEmail('a@b.co')).rejects.toThrow('SMTP_HOST');
  });

  it('emails a link and saves only the hash of its token', async () => {
    service.onModuleInit();
    const [, handler] = jobQueue.register.mock.calls[0] as [
      string,
      (payload: { email: string }) => Promise<void>,
    ];
    for (const account of [null, { id: 'u-1', isBanned: true }]) {
      tx.user.findUnique.mockResolvedValueOnce(account);
      await handler({ email: 'a@b.co' });
    }
    expect(sendEmail).not.toHaveBeenCalled();

    tx.user.findUnique.mockResolvedValueOnce({ id: 'u-1', isBanned: false });
    await handler({ email: 'a@b.co' });
    const [, message] = jest.mocked(sendEmail).mock.calls[0];
    const token = /\/reset-password#token=([\w-]{43})\n/.exec(message.text)![1];
    const saved = JSON.stringify(tx.passwordResetToken.upsert.mock.calls);
    expect(saved).toContain('tokenHash');
    expect(saved).not.toContain(token);
  });

  it('refuses an unknown link and one that another request just used', async () => {
    const dto = { token: 't', newPassword: 'new-password' };
    tx.passwordResetToken.findFirst.mockResolvedValueOnce(null);
    await expect(service.resetPassword(dto)).rejects.toMatchObject({
      response: { code: 'RESET_LINK_INVALID' },
    });

    tx.passwordResetToken.findFirst.mockResolvedValueOnce({ userId: 'u-1' });
    tx.passwordResetToken.deleteMany.mockResolvedValueOnce({ count: 0 });
    await expect(service.resetPassword(dto)).rejects.toMatchObject({
      response: { code: 'RESET_LINK_INVALID' },
    });
    expect(tx.user.update).not.toHaveBeenCalled();
  });
});
