import { createServer, type AddressInfo, type Socket } from 'node:net';
import { firstValueFrom } from 'rxjs';
import { CacheService } from '../common/scale/cache.service';
import { encodeRespCommand, readRespReply } from '../common/scale/redis-client';
import { EventsService } from './events.service';

/** The few Redis commands that sharing events needs. */
async function startFakeRedis() {
  const listeners = new Set<Socket>();
  const waiting: Array<() => void> = [];
  const server = createServer((socket) => {
    let data = Buffer.alloc(0);
    socket.on('error', () => undefined);
    socket.on('close', () => listeners.delete(socket));
    socket.on('data', (chunk) => {
      data = Buffer.concat([data, chunk]);
      for (let read = readRespReply(data); read; read = readRespReply(data)) {
        data = data.subarray(read.end);
        const [command, channel, message] = read.value as string[];
        if (command === 'AUTH') socket.write('+OK\r\n');
        if (command === 'SUBSCRIBE') {
          socket.write('*3\r\n$9\r\nsubscribe\r\n$1\r\nx\r\n:1\r\n');
          listeners.add(socket);
          waiting.shift()?.();
        }
        if (command === 'PUBLISH') {
          const push = Buffer.from(
            encodeRespCommand(['message', channel, message]),
          );
          for (const listener of listeners) {
            // Split inside the message, as a slow network would.
            listener.write(push.subarray(0, 60));
            setTimeout(() => listener.write(push.subarray(60)), 5);
          }
          socket.write(`:${listeners.size}\r\n`);
        }
      }
    });
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  return {
    url: `redis://:secret@127.0.0.1:${(server.address() as AddressInfo).port}`,
    nextSubscriber: () => new Promise<void>((done) => waiting.push(done)),
    dropAll: () => listeners.forEach((socket) => socket.destroy()),
    stop: () => new Promise((done) => server.close(done)),
  };
}

describe('EventsService with Redis', () => {
  it('delivers events between servers, and again after a lost connection', async () => {
    const redis = await startFakeRedis();
    const cache = new CacheService();
    const [sender, receiver] = [new EventsService(), new EventsService(cache)];
    for (const service of [sender, receiver]) {
      const subscribed = redis.nextSubscriber();
      service.shareThrough(redis.url);
      await subscribed;
    }
    const own: unknown[] = [];
    const watching = sender.stream('s-1', 0).subscribe((e) => own.push(e));
    try {
      cache.set('stats:s-1', 1);
      let arrived = firstValueFrom(receiver.stream('s-1', 0));
      sender.emit('s-1', 'SALE_COMPLETED', { note: 'ร้านกาแฟ' });
      expect(await arrived).toMatchObject({
        type: 'SALE_COMPLETED',
        data: { storeId: 's-1', payload: { note: 'ร้านกาแฟ' } },
      });
      expect(cache.get('stats:s-1')).toBeUndefined();

      const reconnected = [redis.nextSubscriber(), redis.nextSubscriber()];
      redis.dropAll();
      await Promise.all(reconnected);
      arrived = firstValueFrom(receiver.stream('s-1', 0));
      sender.emit('s-1', 'LOW_STOCK');
      expect((await arrived).type).toBe('LOW_STOCK');
      // The sender ignores its own copies.
      expect(own).toHaveLength(2);
    } finally {
      watching.unsubscribe();
      sender.onModuleDestroy();
      receiver.onModuleDestroy();
      await redis.stop();
    }
  });
});
