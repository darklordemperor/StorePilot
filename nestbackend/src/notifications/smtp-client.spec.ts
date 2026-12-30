import { createServer, type AddressInfo, type Server } from 'node:net';
import { buildDigestEmail } from './digest-email';
import { buildEmail, resolveSmtpConfig, sendEmail } from './smtp-client';

describe('SMTP client', () => {
  let server: Server;
  let received: string;
  let replies: Record<string, string>;
  let port: number;

  beforeEach(async () => {
    received = '';
    replies = {
      EHLO: '250-mail.test\r\n250 SIZE 1000\r\n',
      MAIL: '250 ok\r\n',
      RCPT: '250 ok\r\n',
      DATA: '354 go\r\n',
      QUIT: '221 bye\r\n',
    };
    server = createServer((socket) => {
      let inMessage = false;
      socket.write('220 ready\r\n');
      socket.on('error', () => undefined);
      socket.on('data', (chunk) => {
        const text = chunk.toString('utf8');
        received += text;
        if (inMessage) {
          if (!text.endsWith('\r\n.\r\n')) return;
          inMessage = false;
          socket.write('250 queued\r\n');
          return;
        }
        const verb = text.slice(0, 4).toUpperCase();
        inMessage = verb === 'DATA' && replies.DATA.startsWith('354');
        socket.write(replies[verb] ?? '500 unknown\r\n');
      });
    });
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    port = (server.address() as AddressInfo).port;
  });

  afterEach(() => new Promise((done) => server.close(done)));

  const config = (extra = {}) => ({
    host: '127.0.0.1',
    port,
    secure: false,
    from: 'store@example.com',
    ...extra,
  });
  const message = {
    to: ['owner@example.com'],
    subject: 'สรุป',
    text: 'ยอดขาย',
  };

  it('delivers a UTF-8 message', async () => {
    await sendEmail(config(), message);
    expect(received).toContain('MAIL FROM:<store@example.com>');
    expect(received).toContain('RCPT TO:<owner@example.com>');
    expect(received).toContain(Buffer.from('ยอดขาย').toString('base64'));
  });

  it('fails on an unavailable endpoint and recovers when SMTP returns', async () => {
    await expect(sendEmail(config({ port: 1 }), message)).rejects.toThrow();
    await sendEmail(config(), message);
    expect(received).toContain('RCPT TO:');
  });

  it('reports the refused step', async () => {
    replies.RCPT = '550 no such user\r\n';
    await expect(sendEmail(config(), message)).rejects.toThrow(
      'SMTP RCPT TO failed: 550 no such user',
    );
  });

  it('never sends a login over an unencrypted connection', async () => {
    const login = config({ user: 'store', password: 'secret' });
    await expect(sendEmail(login, message)).rejects.toThrow('no TLS');
    expect(received).not.toContain('AUTH');
  });

  it('refuses addresses and subjects that could add commands or headers', async () => {
    const to = ['a@example.com>\r\nRCPT TO:<b@example.com'];
    await expect(sendEmail(config(), { ...message, to })).rejects.toThrow(
      'Invalid email address',
    );
    const email = buildEmail('a@example.com', {
      ...message,
      subject: `x\r\nBcc: b@example.com ${'ก'.repeat(60)}`,
    });
    expect(email).not.toContain('Bcc');
    expect(email.split('\r\n').every((line) => line.length <= 90)).toBe(true);
  });

  it('reads settings from the environment', () => {
    expect(resolveSmtpConfig({})).toBeNull();
    expect(
      resolveSmtpConfig({ SMTP_HOST: 'mail.test', SMTP_SECURE: 'true' }),
    ).toMatchObject({ port: 465, secure: true, from: 'storepilot@mail.test' });
    expect(resolveSmtpConfig({ SMTP_HOST: 'mail.test' })?.port).toBe(587);
  });

  it('writes the digest with the store currency and local date', () => {
    const email = buildDigestEmail(['owner@example.com'], {
      storeName: 'Nimble',
      currency: 'THB',
      timezone: 'Asia/Bangkok',
      generatedAt: '2026-12-22T20:00:00.000Z',
      summary: { netSales: '1500.5', netProfit: 200 },
      alerts: {
        total: 1,
        lowStockCount: 1,
        pendingTransfers: 0,
        pendingStockCounts: 0,
        cashVarianceShifts: 0,
      },
    });
    expect(email.subject).toContain('Nimble 2026-12-23');
    expect(email.text).toContain('Net sales (excl. tax): 1500.50 THB');
  });
});
