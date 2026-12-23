import type { Socket } from 'node:net';
import {
  encodeRespCommand,
  openRedisSocket,
  parseRedisUrl,
  readRespReply,
} from './redis-client';

const PING_MS = 20_000;
const MAX_RETRY_MS = 30_000;

/** Listens to one Redis channel and reconnects until it is closed. */
export class RedisSubscriber {
  private socket: Socket | null = null;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private failures = 0;
  private closed = false;

  constructor(
    private readonly url: string,
    private readonly channel: string,
    private readonly handlers: {
      onMessage: (message: string) => void;
      /** Called with an error on the first failure, and without one once listening. */
      onStatus: (error?: Error) => void;
    },
  ) {}

  open(): void {
    const config = parseRedisUrl(this.url);
    const socket = openRedisSocket(config);
    this.socket = socket;
    let pending = Buffer.alloc(0);
    let failure = new Error('Redis closed the connection');

    // No answer to several pings means the connection is dead.
    socket.setTimeout(PING_MS * 3, () =>
      socket.destroy(new Error('Redis stopped answering')),
    );
    socket.on('connect', () => {
      const commands = [['SUBSCRIBE', this.channel]];
      if (config.password) commands.unshift(['AUTH', config.password]);
      socket.write(commands.map(encodeRespCommand).join(''));
      this.pingTimer = setInterval(
        () => socket.write(encodeRespCommand(['PING'])),
        PING_MS,
      );
      this.pingTimer.unref();
    });
    socket.on('data', (chunk: Buffer) => {
      pending = Buffer.concat([pending, chunk]);
      try {
        let reply = readRespReply(pending);
        while (reply) {
          pending = pending.subarray(reply.end);
          this.handleReply(reply.value);
          reply = readRespReply(pending);
        }
      } catch (error) {
        socket.destroy(error as Error);
      }
    });
    socket.on('error', (error) => {
      failure = error;
    });
    socket.on('close', () => {
      if (this.pingTimer) clearInterval(this.pingTimer);
      if (this.closed) return;
      if (this.failures === 0) this.handlers.onStatus(failure);
      const delay = Math.min(MAX_RETRY_MS, 500 * 2 ** this.failures);
      this.failures += 1;
      this.retryTimer = setTimeout(() => this.open(), delay);
      this.retryTimer.unref();
    });
  }

  close(): void {
    this.closed = true;
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.socket?.destroy();
  }

  private handleReply(reply: unknown): void {
    if (!Array.isArray(reply)) return;
    const [kind, , message] = reply as unknown[];
    if (kind === 'subscribe') {
      this.failures = 0;
      this.handlers.onStatus();
    } else if (kind === 'message' && typeof message === 'string') {
      this.handlers.onMessage(message);
    }
  }
}
