import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { EmailConfirmationService } from '../src/auth/email-confirmation.service';
import { PasswordResetService } from '../src/auth/password-reset.service';
import { generateTotpCode } from '../src/auth/totp.util';
import { resolveSmtpConfig, sendEmail } from '../src/notifications/smtp-client';
import { PrismaService } from '../src/prisma/prisma.service';

jest.mock('../src/notifications/smtp-client', () => ({
  resolveSmtpConfig: jest.fn(),
  sendEmail: jest.fn(),
}));

// Password hashing is slow on purpose, and these tests do a lot of it.
jest.setTimeout(60_000);

const databaseUrl = process.env.STOREPILOT_TEST_DATABASE_URL;
const describeWithDatabase = databaseUrl ? describe : describe.skip;

describeWithDatabase('Sign-in (e2e)', () => {
  const run = randomUUID();
  const password = 'right-pass-1';
  let app: INestApplication;
  let prisma: PrismaService;

  const address = (name: string) => `${name}-${run}@storepilot.test`;
  const post = (path: string, body: object, accessToken?: string) => {
    const call = request(app.getHttpServer() as Server).post(`/auth/${path}`);
    if (accessToken) void call.auth(accessToken, { type: 'bearer' });
    return call.send(body);
  };
  const status = async (path: string, body: object, accessToken?: string) =>
    (await post(path, body, accessToken)).status;
  const setMailServer = (on: boolean) =>
    jest
      .mocked(resolveSmtpConfig)
      .mockReturnValue(on ? ({ host: 'mail.test' } as never) : null);
  const lastEmailedToken = () => {
    const [, message] = jest.mocked(sendEmail).mock.lastCall!;
    return /#token=([\w.-]+)/.exec(message.text)![1];
  };
  async function signUp(name: string) {
    const response = await post('register', {
      email: address(name),
      password,
    });
    return response.body as {
      accessToken: string;
      refreshToken: string;
      user: { id: string };
    };
  }

  beforeAll(async () => {
    if (!databaseUrl || !new URL(databaseUrl).pathname.endsWith('_test')) {
      throw new Error('Use a disposable PostgreSQL database named *_test');
    }
    process.env.DATABASE_URL = databaseUrl;
    process.env.JWT_SECRET = randomUUID();
    process.env.THROTTLE_DISABLED = 'true';
    const module = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = module.createNestApplication({ logger: false });
    // Supertest may close its temporary listener when the first response
    // finishes while other connections in the same burst are still opening.
    await app.listen(0, '127.0.0.1');
    prisma = app.get(PrismaService);
  });

  beforeEach(() => setMailServer(false));

  afterAll(async () => {
    await prisma?.user.deleteMany({ where: { email: { contains: run } } });
    await prisma?.signInAttempt.deleteMany();
    await app?.close();
  });

  it('locks an address after 10 wrong passwords, also when sent at once', async () => {
    await signUp('lock');
    for (const name of ['lock', 'nobody']) {
      const email = address(name);
      const replies = await Promise.all(
        Array.from({ length: 14 }, () =>
          status('login', { email, password: 'wrong-pass-1' }),
        ),
      );
      expect(replies.filter((code) => code === 401)).toHaveLength(10);
      expect(replies.filter((code) => code === 429)).toHaveLength(4);
    }
    const signIn = { email: address('lock'), password };
    expect(await status('login', signIn)).toBe(429);

    // It opens again by itself, and trying meanwhile does not delay that.
    await prisma.$executeRaw`
      UPDATE "SignInAttempt" SET "lastAttemptAt" = "lastAttemptAt" - INTERVAL '16 minutes'
    `;
    expect(await status('login', signIn)).toBe(201);
    // Signing in starts the count again.
    for (let i = 0; i < 9; i++) {
      await post('login', { ...signIn, password: 'wrong-pass-1' }).expect(401);
    }
    expect(await status('login', signIn)).toBe(201);
    expect(await status('login', { ...signIn, password: 'wrong-pass-1' })).toBe(
      401,
    );
  });

  it('opens a locked account when its password is reset', async () => {
    const email = address('reset');
    await signUp('reset');
    for (let i = 0; i < 11; i++) {
      await post('login', { email, password: 'wrong-pass-1' });
    }
    expect(await status('login', { email, password })).toBe(429);
    setMailServer(true);
    await app.get(PasswordResetService).sendResetEmail(email);
    const token = lastEmailedToken();
    await post('reset-password', { token, newPassword: 'new-pass-1' }).expect(
      200,
    );
    expect(await status('login', { email, password: 'new-pass-1' })).toBe(201);
  });

  it('lets a new account in only after its address is confirmed', async () => {
    setMailServer(true);
    const email = address('confirm');
    const registered = await post('register', { email, password }).expect(201);
    expect(registered.body).toEqual({ confirmationRequired: true });
    expect(registered.headers['set-cookie']).toBeUndefined();

    const early = await post('login', { email, password });
    expect([early.status, (early.body as { code: string }).code]).toEqual([
      403,
      'EMAIL_NOT_CONFIRMED',
    ]);
    // Without the password the reply says nothing about it.
    expect(await status('login', { email, password: 'wrong-pass-1' })).toBe(
      401,
    );

    await app.get(EmailConfirmationService).sendConfirmationEmail(email);
    const token = lastEmailedToken();
    // The link must not work as a sign-in token, nor the other way round.
    await request(app.getHttpServer() as Server)
      .get('/auth/me')
      .auth(token, { type: 'bearer' })
      .expect(401);
    const { accessToken } = await (setMailServer(false), signUp('other'));
    setMailServer(true);
    expect(await status('confirm-email', { token: accessToken })).toBe(400);
    expect(await status('confirm-email', { token: `${token}x` })).toBe(400);

    expect(await status('confirm-email', { token })).toBe(200);
    expect(await status('login', { email, password })).toBe(201);

    // Nothing more is sent, and the reply never tells who has an account.
    jest.mocked(sendEmail).mockClear();
    await app.get(EmailConfirmationService).sendConfirmationEmail(email);
    expect(sendEmail).not.toHaveBeenCalled();
    for (const name of ['confirm', 'nobody']) {
      const reply = await post('resend-confirmation', { email: address(name) });
      expect([reply.status, reply.body]).toEqual([202, { success: true }]);
    }
  });

  it('accepts each recovery code once', async () => {
    const email = address('codes');
    // New accounts are staff, who can protect their accounts too.
    await signUp('codes');
    const signedIn = await post('login', { email, password });
    const { accessToken } = signedIn.body as { accessToken: string };
    const setup = await post('2fa/setup', {}, accessToken);
    const { secret } = setup.body as { secret: string };
    const enabled = await post(
      '2fa/enable',
      { code: generateTotpCode(secret) },
      accessToken,
    );
    const { recoveryCodes } = enabled.body as { recoveryCodes: string[] };
    expect(new Set(recoveryCodes).size).toBe(10);
    // A stolen session cannot replace the app without a code.
    expect(await status('2fa/setup', {}, accessToken)).toBe(400);

    const login = (totpCode: string) =>
      status('login', { email, password, totpCode });
    const [first, second, third] = recoveryCodes;
    const both = await Promise.all([login(first), login(first)]);
    expect(both.sort()).toEqual([201, 401]);
    expect(await login(second.toLowerCase().replaceAll('-', ' '))).toBe(201);
    expect(await login('AAAA-BBBB-CCCC-DDDD')).toBe(401);
    const left = await request(app.getHttpServer() as Server)
      .get('/auth/2fa/recovery-codes')
      .auth(accessToken, { type: 'bearer' });
    expect(left.body).toEqual({ remaining: 8 });

    const replaced = await post(
      '2fa/recovery-codes',
      { code: generateTotpCode(secret) },
      accessToken,
    );
    const { recoveryCodes: fresh } = replaced.body as {
      recoveryCodes: string[];
    };
    expect(await login(third)).toBe(401);
    expect(await login(fresh[0])).toBe(201);
    expect(await status('2fa/disable', { code: fresh[1] }, accessToken)).toBe(
      201,
    );
    expect(await status('login', { email, password })).toBe(201);
  });

  it('stops access tokens as soon as their session ends', async () => {
    const email = address('ends');
    const { accessToken: first } = await signUp('ends');
    const signIn = async (secret: string) =>
      (
        (await post('login', { email, password: secret })).body as {
          accessToken: string;
          refreshToken: string;
        }
      ).accessToken;
    const me = async (token: string) =>
      (
        await request(app.getHttpServer() as Server)
          .get('/auth/me')
          .auth(token, { type: 'bearer' })
      ).status;
    const second = await signIn(password);
    expect([await me(first), await me(second)]).toEqual([200, 200]);

    const changed = await request(app.getHttpServer() as Server)
      .patch('/auth/password')
      .auth(second, { type: 'bearer' })
      .send({ currentPassword: password, newPassword: 'changed-pass-1' })
      .expect(200);
    const { accessToken, refreshToken } = changed.body as {
      accessToken: string;
      refreshToken: string;
    };
    expect([await me(first), await me(second), await me(accessToken)]).toEqual([
      401, 401, 200,
    ]);

    // Renewing keeps the old token working; signing out ends only that session.
    const renewed = await post('refresh', { refreshToken });
    const next = renewed.body as { accessToken: string; refreshToken: string };
    const other = await signIn('changed-pass-1');
    expect([await me(accessToken), await me(next.accessToken)]).toEqual([
      200, 200,
    ]);
    await post('logout', { refreshToken: next.refreshToken });
    expect([
      await me(accessToken),
      await me(next.accessToken),
      await me(other),
    ]).toEqual([401, 401, 200]);
  });

  it.each([10, 50, 100])(
    'keeps one active successor after %i parallel refreshes',
    async (count) => {
      const { refreshToken, user } = await signUp('burst-' + count);
      const replies = await Promise.all(
        Array.from({ length: count }, () => post('refresh', { refreshToken })),
      );
      expect(replies.map((reply) => reply.status)).toEqual(
        Array(count).fill(201),
      );
      const tokens = await prisma.refreshToken.findMany({
        where: { userId: user.id, revokedAt: null },
        select: { familyId: true },
      });
      expect(tokens).toHaveLength(1);
      expect(
        await prisma.refreshToken.count({
          where: { userId: user.id, familyId: tokens[0].familyId },
        }),
      ).toBe(count + 1);
    },
  );

  it('rejects an expired predecessor even inside the overlap window', async () => {
    const { refreshToken, user } = await signUp('expired-predecessor');
    await post('refresh', { refreshToken }).expect(201);
    await prisma.refreshToken.updateMany({
      where: { userId: user.id, revokedAt: { not: null } },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    await post('refresh', { refreshToken }).expect(401);
  });

  it('lets tabs refresh together but still ends a session on real reuse', async () => {
    const { refreshToken } = await signUp('tabs');
    const refresh = (token: string) => post('refresh', { refreshToken: token });
    const tabs = await Promise.all(
      Array.from({ length: 8 }, () => refresh(refreshToken)),
    );
    expect(tabs.map((reply) => reply.status)).toEqual(Array(8).fill(201));
    const tokens = tabs.map(
      ({ body }) => (body as { refreshToken: string }).refreshToken,
    );

    // Signing out ends all of them, even while other tabs are renewing.
    const [, ...renewed] = await Promise.all([
      post('logout', { refreshToken: tokens[0] }),
      ...tokens.slice(1).map(refresh),
    ]);
    const late = renewed
      .filter((reply) => reply.status === 201)
      .map(({ body }) => (body as { refreshToken: string }).refreshToken);
    for (const token of [refreshToken, ...tokens, ...late]) {
      expect((await refresh(token)).status).toBe(401);
    }

    const reused = await signUp('reused');
    const next = await refresh(reused.refreshToken);
    await prisma.refreshToken.updateMany({
      where: { userId: reused.user.id, revokedAt: { not: null } },
      data: { revokedAt: new Date(Date.now() - 60_000) },
    });
    expect((await refresh(reused.refreshToken)).status).toBe(401);
    const { refreshToken: newest } = next.body as { refreshToken: string };
    expect((await refresh(newest)).status).toBe(401);
  });
});
