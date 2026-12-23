import * as net from 'node:net';
import { gunzipSync } from 'node:zlib';
import type { Request, Response } from 'express';
import {
  resolveCursorOption,
  resolvePaginationSkip,
} from '../dto/pagination-query.dto';
import {
  resolveMediaStorage,
  serveUploadedImage,
  validateAndStoreImage,
} from '../image-upload.util';
import { responseCompressionMiddleware } from '../middleware/compression.middleware';
import { buildS3SigV4Headers, uploadObjectToS3 } from '../s3-storage.util';
import { CacheService } from './cache.service';
import {
  encodeRespCommand,
  parseRedisUrl,
  readRespReply,
  RedisMiniClient,
} from './redis-client';

describe('System Design Scale Infrastructure', () => {
  it('caches values with TTL, LRU eviction, and prefix invalidation', async () => {
    const cache = new CacheService();
    let calls = 0;

    const first = await cache.getOrSet('stats:a', 5_000, () => {
      calls += 1;
      return Promise.resolve({ total: 100 });
    });
    const second = await cache.getOrSet('stats:a', 5_000, () => {
      calls += 1;
      return Promise.resolve({ total: 200 });
    });

    expect(first).toEqual({ total: 100 });
    expect(second).toEqual({ total: 100 });
    expect(calls).toBe(1);

    cache.set('stats:b', 2, 5_000);
    cache.set('other:c', 3, 5_000);
    expect(cache.invalidatePrefix('stats:')).toBe(2);
    expect(cache.get('stats:a')).toBeUndefined();
    expect(cache.get('other:c')).toBe(3);
    expect(cache.stats().hits).toBeGreaterThanOrEqual(2);

    // Expiry, overwrite, LRU eviction, and clear branches
    cache.set('exp', 'soon', -1);
    expect(cache.get('exp')).toBeUndefined();
    cache.set('other:c', 4, 5_000);
    expect(cache.get('other:c')).toBe(4);
    for (let i = 0; i < 60; i += 1) {
      cache.set(`bulk:${i}`, i, 5_000);
    }
    cache.clear();
    expect(cache.stats().size).toBe(0);
  });

  it('encodes/parses Redis RESP2 protocol and parses redis:// URLs', () => {
    expect(parseRedisUrl('redis://:secret@redis.local:6380/0')).toEqual({
      host: 'redis.local',
      port: 6380,
      password: 'secret',
      tls: false,
    });
    expect(parseRedisUrl('rediss://cache.example.com')).toEqual({
      host: 'cache.example.com',
      port: 6379,
      password: undefined,
      tls: true,
    });
    expect(encodeRespCommand(['GET', 'k1'])).toBe(
      '*2\r\n$3\r\nGET\r\n$2\r\nk1\r\n',
    );
    const read = (raw: string) => readRespReply(Buffer.from(raw))?.value;
    expect(read('+PONG\r\n')).toBe('PONG');
    expect(read(':42\r\n')).toBe(42);
    expect(read('$-1\r\n')).toBeNull();
    expect(read('*-1\r\n')).toBeNull();
    // The length counts bytes, and Thai letters take three each.
    expect(read('$9\r\nร้า\r\n')).toBe('ร้า');
    expect(read('*2\r\n$1\r\na\r\n:1\r\n')).toEqual(['a', 1]);
    for (const partial of ['', '$5', '$5\r\nhel', '*2\r\n$1\r\na\r\n']) {
      expect(readRespReply(Buffer.from(partial))).toBeNull();
    }
    expect(() => read('?unknown\r\n')).toThrow('unknown reply');
    expect(resolvePaginationSkip(undefined)).toBeUndefined();
    expect(resolvePaginationSkip({ offset: 10 })).toBe(10);
    expect(() => read('-ERR boom\r\n')).toThrow('Redis error: ERR boom');
  });

  it('signs S3/R2 PUT requests with AWS SigV4 headers', () => {
    const headers = buildS3SigV4Headers({
      method: 'PUT',
      url: 'https://r2.example.com/storepilot-media/avatars/u1.png',
      region: 'auto',
      accessKeyId: 'AKIA_TEST',
      secretAccessKey: 'SECRET_TEST',
      payload: Buffer.from('png-bytes'),
      contentType: 'image/png',
      now: new Date('2026-12-16T12:00:00.000Z'),
    });
    expect(headers['Content-Type']).toBe('image/png');
    expect(headers['x-amz-date']).toBe('20261216T120000Z');
    expect(headers['x-amz-content-sha256']).toHaveLength(64);
    expect(headers.Authorization).toContain(
      'AWS4-HMAC-SHA256 Credential=AKIA_TEST/20261216/auto/s3/aws4_request',
    );
  });

  it('exercises RedisMiniClient over a local mock TCP server and S3 upload/storage adapter', async () => {
    const server = net.createServer((socket) => {
      socket.on('data', (chunk) => {
        const text = chunk.toString('utf8');
        if (text.includes('GET')) socket.write('$5\r\nhello\r\n');
        else if (text.includes('SET')) socket.write('+OK\r\n');
        else if (text.includes('KEYS'))
          socket.write('*1\r\n$13\r\nstorepilot:k1\r\n');
        else if (text.includes('DEL')) socket.write(':1\r\n');
        else socket.write('+PONG\r\n');
      });
    });
    await new Promise<void>((resolve) =>
      server.listen(0, '127.0.0.1', resolve),
    );
    const addr = server.address() as net.AddressInfo;

    try {
      const client = new RedisMiniClient(`redis://127.0.0.1:${addr.port}`);
      expect(await client.get('k1')).toBe('hello');
      await expect(client.setPx('k1', 'hello', 5_000)).resolves.toBeUndefined();
      expect(await client.delByPrefix('k')).toBe(1);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }

    const origFetch = global.fetch;
    global.fetch = jest
      .fn()
      .mockResolvedValueOnce({ ok: true, status: 200 })
      .mockResolvedValueOnce({ ok: false, status: 403 });
    try {
      const cfg = {
        endpoint: 'https://r2.example.com/',
        region: 'auto',
        bucket: 'media',
        accessKeyId: 'AKIA',
        secretAccessKey: 'SECRET',
        publicBaseUrl: 'https://cdn.example.com/',
      };
      expect(
        await uploadObjectToS3(
          cfg,
          'avatars/a.png',
          Buffer.from('x'),
          'image/png',
        ),
      ).toBe('https://cdn.example.com/avatars/a.png');
      await expect(
        uploadObjectToS3(cfg, 'avatars/b.png', Buffer.from('x'), 'image/png'),
      ).rejects.toThrow('HTTP 403');
    } finally {
      global.fetch = origFetch;
    }

    const prevDriver = process.env.MEDIA_STORAGE_DRIVER;
    const prevBase = process.env.S3_PUBLIC_BASE_URL;
    const prevFallback = process.env.S3_LOCAL_FALLBACK;
    process.env.MEDIA_STORAGE_DRIVER = 's3';
    process.env.S3_PUBLIC_BASE_URL = 'https://cdn.example.com';
    process.env.S3_LOCAL_FALLBACK = 'false';
    try {
      const adapter = resolveMediaStorage();
      const url = await adapter.save({
        subdir: 'avatars',
        filename: 'u1.png',
        buffer: Buffer.from('x'),
        contentType: 'image/png',
        publicPrefix: '/api/auth/avatars',
      });
      expect(url).toBe('https://cdn.example.com/avatars/u1.png');

      // A failed upload must not hand back a link to a missing object.
      const s3 = { S3_ENDPOINT: 'https://s3.test', S3_BUCKET: 'b' };
      Object.assign(process.env, s3, { S3_ACCESS_KEY_ID: 'k' });
      const upload = jest
        .spyOn(global, 'fetch')
        .mockResolvedValue(new Response('', { status: 503 }));
      await expect(
        resolveMediaStorage().save({
          subdir: 'avatars',
          filename: 'u1.png',
          buffer: Buffer.from('x'),
          contentType: 'image/png',
          publicPrefix: '/api/auth/avatars',
        }),
      ).rejects.toThrow('could not be stored');
      upload.mockRestore();
      for (const key of [...Object.keys(s3), 'S3_ACCESS_KEY_ID']) {
        delete process.env[key];
      }
    } finally {
      if (prevDriver === undefined) delete process.env.MEDIA_STORAGE_DRIVER;
      else process.env.MEDIA_STORAGE_DRIVER = prevDriver;
      if (prevBase === undefined) delete process.env.S3_PUBLIC_BASE_URL;
      else process.env.S3_PUBLIC_BASE_URL = prevBase;
      if (prevFallback === undefined) delete process.env.S3_LOCAL_FALLBACK;
      else process.env.S3_LOCAL_FALLBACK = prevFallback;
    }
  });

  it('compresses large JSON payloads with gzip while skipping SSE streams', () => {
    const headers = new Map<string, string>();
    let sentPayload: unknown;
    const res = {
      headersSent: false,
      getHeader: (name: string) => headers.get(name.toLowerCase()),
      setHeader: (name: string, value: string) => {
        headers.set(name.toLowerCase(), value);
      },
      send(this: Response, body: unknown): Response {
        sentPayload = body;
        return this;
      },
    } as unknown as Response;

    headers.set('content-type', 'application/json');
    const next = jest.fn();
    responseCompressionMiddleware(
      {
        path: '/api/sales-orders',
        headers: { 'accept-encoding': 'gzip' },
      } as unknown as Request,
      res,
      next,
    );
    expect(next).toHaveBeenCalled();

    const largeJson = JSON.stringify({ rows: 'x'.repeat(2048) });
    res.send(largeJson);
    expect(headers.get('content-encoding')).toBe('gzip');
    expect(Buffer.isBuffer(sentPayload)).toBe(true);
    expect(gunzipSync(sentPayload as Buffer).toString('utf8')).toBe(largeJson);

    // SSE stream must bypass compression
    const sseNext = jest.fn();
    const sseRes = { send: jest.fn() } as unknown as Response;
    const originalSend = sseRes.send;
    responseCompressionMiddleware(
      {
        path: '/api/events/stream',
        headers: { 'accept-encoding': 'br, gzip' },
      } as unknown as Request,
      sseRes,
      sseNext,
    );
    expect(sseNext).toHaveBeenCalled();
    expect(sseRes.send).toBe(originalSend);

    // Brotli compression + small payload / already-encoded skips
    const brHeaders = new Map<string, string>([
      ['content-type', 'application/json'],
    ]);
    let brBody: unknown;
    const brRes = {
      headersSent: false,
      getHeader: (name: string) => brHeaders.get(name.toLowerCase()),
      setHeader: (name: string, value: string) => {
        brHeaders.set(name.toLowerCase(), value);
      },
      send(this: Response, body: unknown): Response {
        brBody = body;
        return this;
      },
    } as unknown as Response;
    responseCompressionMiddleware(
      {
        path: '/api/products',
        headers: { 'accept-encoding': 'br, gzip' },
      } as unknown as Request,
      brRes,
      jest.fn(),
    );
    brRes.send('tiny');
    expect(brHeaders.get('content-encoding')).toBeUndefined();
    brRes.send(JSON.stringify({ big: 'y'.repeat(2048) }));
    expect(brHeaders.get('content-encoding')).toBe('br');
    expect(Buffer.isBuffer(brBody)).toBe(true);
  });

  it('resolves cursor keyset pagination options and media storage adapter', async () => {
    const cursorId = '11111111-1111-4111-8111-111111111111';
    expect(resolveCursorOption({ cursor: cursorId })).toEqual({ id: cursorId });
    expect(
      resolvePaginationSkip({ cursor: cursorId, page: 3, limit: 20 }),
    ).toBe(1);
    expect(resolvePaginationSkip({ page: 3, limit: 20 })).toBe(40);
    expect(typeof resolveMediaStorage().save).toBe('function');

    // Image validation & serving error branches
    await expect(
      validateAndStoreImage({
        id: 'u1',
        dataUrl: 'https://cdn.example.com/a.png',
        subdir: 'avatars',
        publicPrefix: '/api/auth/avatars',
        label: 'Avatar',
      }),
    ).resolves.toBe('https://cdn.example.com/a.png');
    await expect(
      validateAndStoreImage({
        id: 'u1',
        dataUrl: 'http://insecure.example/a.png',
        subdir: 'avatars',
        publicPrefix: '/api/auth/avatars',
        label: 'Avatar',
      }),
    ).rejects.toThrow('Avatar must be');
    expect(() =>
      serveUploadedImage({
        filename: '../etc/passwd',
        subdir: 'avatars',
        notFoundMessage: 'Not found',
        res: {} as Response,
      }),
    ).toThrow('Not found');
    expect(() =>
      serveUploadedImage({
        filename: 'missing-file-123.png',
        subdir: 'avatars',
        notFoundMessage: 'Not found',
        res: {} as Response,
      }),
    ).toThrow('Not found');

    // CacheService L2 Redis delegation branches
    const l2Cache = new CacheService();
    (l2Cache as unknown as { redis: unknown }).redis = {
      get: jest
        .fn()
        .mockResolvedValueOnce(JSON.stringify({ from: 'redis' }))
        .mockRejectedValueOnce(new Error('offline')),
      setPx: jest.fn().mockRejectedValueOnce(new Error('offline')),
      delByPrefix: jest.fn().mockRejectedValue(new Error('offline')),
    };
    await expect(
      l2Cache.getOrSet('redis-hit', 5_000, () =>
        Promise.resolve({ from: 'db' }),
      ),
    ).resolves.toEqual({ from: 'redis' });
    await expect(
      l2Cache.getOrSet('redis-miss', 5_000, () =>
        Promise.resolve({ from: 'db' }),
      ),
    ).resolves.toEqual({ from: 'db' });
    expect(l2Cache.invalidatePrefix('redis-')).toBe(2);
    l2Cache.clear();
    expect(l2Cache.stats().backend).toBe('redis+memory');
  });
});
