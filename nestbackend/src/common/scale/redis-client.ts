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

export function parseRespReply(raw: string): string | number | string[] | null {
  if (!raw.length) return null;
  const prefix = raw[0];
  const firstCrLf = raw.indexOf('\r\n');
  if (firstCrLf === -1) return null;
  const head = raw.slice(1, firstCrLf);

  if (prefix === '+') return head;
  if (prefix === ':') return Number(head);
  if (prefix === '-') throw new Error(`Redis error: ${head}`);
  if (prefix === '$') {
    const len = Number(head);
    if (len < 0) return null;
    return raw.slice(firstCrLf + 2, firstCrLf + 2 + len);
  }
  if (prefix === '*') {
    const count = Number(head);
    if (count < 0) return null;
    const items: string[] = [];
    let cursor = firstCrLf + 2;
    for (let i = 0; i < count; i += 1) {
      const lenEnd = raw.indexOf('\r\n', cursor);
      if (lenEnd === -1) break;
      const itemLen = Number(raw.slice(cursor + 1, lenEnd));
      cursor = lenEnd + 2;
      if (itemLen >= 0) {
        items.push(raw.slice(cursor, cursor + itemLen));
        cursor += itemLen + 2;
      }
    }
    return items;
  }
  return null;
}

export class RedisMiniClient {
  private readonly config: ParsedRedisUrl;
  private readonly keyPrefix: string;

  constructor(url: string, keyPrefix = 'storepilot:') {
    this.config = parseRedisUrl(url);
    this.keyPrefix = keyPrefix;
  }

  async command(
    args: string[],
    timeoutMs = 1_500,
  ): Promise<string | number | string[] | null> {
    return new Promise((resolve, reject) => {
      const socket = this.config.tls
        ? tls.connect({ host: this.config.host, port: this.config.port })
        : net.createConnection({
            host: this.config.host,
            port: this.config.port,
          });
      let buffer = '';
      let settled = false;
      const finish = (
        err?: Error,
        value?: string | number | string[] | null,
      ) => {
        if (settled) return;
        settled = true;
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
        buffer += chunk.toString('utf8');
        if (this.config.password && buffer.startsWith('+OK\r\n')) {
          buffer = buffer.slice(5);
          if (!buffer.length) return;
        }
        try {
          if (buffer.includes('\r\n')) {
            finish(undefined, parseRespReply(buffer));
          }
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
    const deleted = await this.command(['DEL', ...reply]);
    return typeof deleted === 'number' ? deleted : reply.length;
  }
}
