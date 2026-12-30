import { dependency } from '../../metrics/tracing';
import * as net from 'node:net';
import * as tls from 'node:tls';

export interface ParsedRedisUrl {
  host: string;
  port: number;
  password?: string;
  tls: boolean;
}

export function parseRedisUrl(rawUrl: string): ParsedRedisUrl {
  const url = new URL(rawUrl);
  return {
    host: url.hostname || '127.0.0.1',
    port: Number(url.port) || 6379,
    password: url.password ? decodeURIComponent(url.password) : undefined,
    tls: url.protocol === 'rediss:',
  };
}

export function encodeRespCommand(args: string[]): string {
  const parts = [`*${args.length}\r\n`];
  for (const arg of args) {
    parts.push(`$${Buffer.byteLength(arg, 'utf8')}\r\n${arg}\r\n`);
  }
  return parts.join('');
}

type RespValue = string | number | null | RespValue[];

/**
 * Reads one reply that starts at `start` and returns where it ends, or null
 * when the rest has not arrived yet. Lengths are in bytes, so it needs a Buffer.
 */
export function readRespReply(
  data: Buffer,
  start = 0,
): { value: RespValue; end: number } | null {
  const lineEnd = data.indexOf('\r\n', start);
  if (lineEnd === -1) return null;
  const kind = String.fromCharCode(data[start]);
  const head = data.toString('utf8', start + 1, lineEnd);
  const next = lineEnd + 2;
  switch (kind) {
    case '+':
      return { value: head, end: next };
    case ':':
      return { value: Number(head), end: next };
    case '-':
      throw new Error(`Redis error: ${head}`);
    case '$': {
      const length = Number(head);
      if (length < 0) return { value: null, end: next };
      const end = next + length + 2;
      if (data.length < end) return null;
      return { value: data.toString('utf8', next, next + length), end };
    }
    case '*': {
      const count = Number(head);
      if (count < 0) return { value: null, end: next };
      const items: RespValue[] = [];
      let end = next;
      while (items.length < count) {
        const item = readRespReply(data, end);
        if (!item) return null;
        items.push(item.value);
        end = item.end;
      }
      return { value: items, end };
    }
    default:
      throw new Error('Redis sent an unknown reply');
  }
}

export function openRedisSocket({
  host,
  port,
  tls: useTls,
}: ParsedRedisUrl): net.Socket {
  return useTls ? tls.connect({ host, port }) : net.connect({ host, port });
}

export class RedisMiniClient {
  private readonly config: ParsedRedisUrl;
  private readonly keyPrefix: string;

  constructor(url: string, keyPrefix = 'storepilot:') {
    this.config = parseRedisUrl(url);
    this.keyPrefix = keyPrefix;
  }

  async command(args: string[], timeoutMs = 1_500): Promise<RespValue> {
    const operation = args[0]?.toUpperCase();
    return dependency(
      'redis',
      ['GET', 'SET', 'DEL', 'KEYS', 'INFO', 'PING'].includes(operation)
        ? operation
        : 'OTHER',
      () => this.send(args, timeoutMs),
    );
  }
  private send(args: string[], timeoutMs: number): Promise<RespValue> {
    return new Promise((resolve, reject) => {
      const socket = openRedisSocket(this.config);
      let buffer = Buffer.alloc(0);
      let awaitingAuth = Boolean(this.config.password);
      let settled = false;
      const deadline = setTimeout(
        () => finish(new Error('Redis command timeout')),
        timeoutMs,
      );
      const finish = (err?: Error, value?: RespValue) => {
        if (settled) return;
        settled = true;
        clearTimeout(deadline);
        socket.destroy();
        if (err) reject(err);
        else resolve(value ?? null);
      };

      socket.setTimeout(timeoutMs, () =>
        finish(new Error('Redis command timeout')),
      );
      socket.on('error', (err) => finish(err));
      socket.on('connect', () => {
        const payload = this.config.password
          ? encodeRespCommand(['AUTH', this.config.password]) +
            encodeRespCommand(args)
          : encodeRespCommand(args);
        socket.write(payload);
      });
      socket.on('data', (chunk: Buffer) => {
        buffer = Buffer.concat([buffer, chunk]);
        try {
          let reply = readRespReply(buffer);
          if (reply && awaitingAuth) {
            awaitingAuth = false;
            buffer = buffer.subarray(reply.end);
            reply = readRespReply(buffer);
          }
          if (reply) finish(undefined, reply.value);
        } catch (err) {
          finish(err instanceof Error ? err : new Error(String(err)));
        }
      });
    });
  }

  async get(key: string): Promise<string | null> {
    const reply = await this.command(['GET', `${this.keyPrefix}${key}`]);
    return typeof reply === 'string' ? reply : null;
  }

  async setPx(key: string, value: string, ttlMs: number): Promise<void> {
    await this.command([
      'SET',
      `${this.keyPrefix}${key}`,
      value,
      'PX',
      String(Math.max(100, ttlMs)),
    ]);
  }

  async delByPrefix(prefix: string): Promise<number> {
    const reply = await this.command(['KEYS', `${this.keyPrefix}${prefix}*`]);
    if (!Array.isArray(reply) || !reply.length) return 0;
    const deleted = await this.command(['DEL', ...reply.map(String)]);
    return typeof deleted === 'number' ? deleted : reply.length;
  }
}
