import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { PasswordResetService } from '../src/auth/password-reset.service';
import { sendEmail } from '../src/notifications/smtp-client';
import { PrismaService } from '../src/prisma/prisma.service';

jest.mock('../src/notifications/smtp-client', () => ({
  resolveSmtpConfig: () => ({ host: 'mail.test' }),
  sendEmail: jest.fn(),
}));

const databaseUrl = process.env.STOREPILOT_TEST_DATABASE_URL;
const describeWithDatabase = databaseUrl ? describe : describe.skip;

describeWithDatabase('Password reset (e2e)', () => {
  const email = `reset-${randomUUID()}@storepilot.test`;
  let app: INestApplication;
  let prisma: PrismaService;

  const post = (path: string, body: object) =>
    request(app.getHttpServer() as Server)
      .post(`/auth/${path}`)
      .send(body);
  const reset = (token: string, newPassword: string) =>
    post('reset-password', { token, newPassword });
  async function emailedToken() {
    await app.get(PasswordResetService).sendResetEmail(email);
    const [, message] = jest.mocked(sendEmail).mock.lastCall!;
    return /#token=([\w-]+)/.exec(message.text)![1];
  }

  beforeAll(async () => {
    if (!databaseUrl || !new URL(databaseUrl).pathname.endsWith('_test')) {
      throw new Error('Use a disposable PostgreSQL database named *_test');
    }
    process.env.DATABASE_URL = databaseUrl;
    process.env.JWT_SECRET = randomUUID();
    const module = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = module.createNestApplication({ logger: false });
    await app.init();
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    await prisma?.user.deleteMany({ where: { email } });
    await app?.close();
  });

  it('changes the password once and signs every device out', async () => {
    const registered = await post('register', {
      email,
      password: 'old-pass-1',
    });
    const { refreshToken } = registered.body as { refreshToken: string };

    // The reply is the same for an address without an account.
    for (const address of [email, `nobody-${email}`]) {
      const reply = await post('forgot-password', { email: address });
      expect([reply.status, reply.body]).toEqual([202, { success: true }]);
    }

    const replaced = await emailedToken();
    const token = await emailedToken();
    expect((await reset(replaced, 'new-pass-1')).status).toBe(400);

    // Two requests with the same link: only one may win.
    const replies = await Promise.all([
      reset(token, 'new-pass-1'),
      reset(token, 'new-pass-2'),
    ]);
    expect(replies.map(({ status }) => status).sort()).toEqual([200, 400]);
    const winner = replies[0].status === 200 ? 'new-pass-1' : 'new-pass-2';

    expect((await post('login', { email, password: winner })).status).toBe(201);
    const old = await post('login', { email, password: 'old-pass-1' });
    expect(old.status).toBe(401);
    expect((await post('refresh', { refreshToken })).status).toBe(401);
  });

  it('refuses an expired link', async () => {
    const token = await emailedToken();
    await prisma.passwordResetToken.updateMany({
      where: { user: { email } },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    expect((await reset(token, 'new-pass-3')).status).toBe(400);
  });
});
