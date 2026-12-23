import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  assertWebhookUrl,
  isPrivateAddress,
  postWebhook,
} from './webhook-request';

describe('Webhook requests', () => {
  let server: Server;
  let base: string;
  const seen: string[] = [];

  beforeAll(async () => {
    server = createServer((req, res) => {
      seen.push(`${req.method} ${req.url}`);
      if (req.url === '/redirect') {
        res.writeHead(302, { Location: '/internal' }).end();
        return;
      }
      res.end('x'.repeat(2_000));
    });
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    base = `127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterEach(() => {
    delete process.env.WEBHOOK_ALLOW_PRIVATE_HOSTS;
    seen.length = 0;
  });

  afterAll(() => new Promise((done) => server.close(done)));

  it.each([
    'http://127.0.0.1/hook',
    'http://2130706433/hook',
    'http://localhost:3001/api',
    'http://169.254.169.254/latest/meta-data',
    'http://10.0.0.5/',
    'http://[::1]/',
    'http://[::ffff:127.0.0.1]/',
    'http://[fd00::1]/',
    'ftp://example.com/',
  ])('refuses %s', (url) => {
    expect(() => assertWebhookUrl(url)).toThrow('public internet');
  });

  it('accepts public addresses', () => {
    expect(() => assertWebhookUrl('https://example.com/hook')).not.toThrow();
    expect(isPrivateAddress('93.184.216.34')).toBe(false);
    expect(isPrivateAddress('2606:4700::1111')).toBe(false);
    expect(isPrivateAddress('not-an-ip')).toBe(true);
  });

  it('refuses a public-looking name that resolves inside the network', async () => {
    const dns = jest.requireActual<typeof import('node:dns')>('node:dns');
    const lookup = jest
      .spyOn(dns, 'lookup')
      .mockImplementation(((
        _host: string,
        _options: unknown,
        done: (error: null, addresses: object[]) => void,
      ) => done(null, [{ address: '127.0.0.1', family: 4 }])) as never);
    try {
      await expect(
        postWebhook(
          `http://hooks.example.com:${base.split(':')[1]}/`,
          {},
          '{}',
        ),
      ).rejects.toThrow('private network');
      expect(seen).toEqual([]);
    } finally {
      lookup.mockRestore();
    }
  });

  it('posts when private hosts are allowed, trims the reply, and does not follow redirects', async () => {
    process.env.WEBHOOK_ALLOW_PRIVATE_HOSTS = 'true';
    const reply = await postWebhook(`http://${base}/hook`, {}, '{}');
    expect(reply).toEqual({ statusCode: 200, body: 'x'.repeat(500) });
    const redirect = await postWebhook(`http://${base}/redirect`, {}, '{}');
    expect(redirect.statusCode).toBe(302);
    expect(seen).toEqual(['POST /hook', 'POST /redirect']);
  });
});
