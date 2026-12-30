import { createHash, randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { RedisMiniClient } from './redis-client';

const epoch = 'storepilot:v2:epoch';
const release =
  "if redis.call('get',KEYS[1])==ARGV[1] then return redis.call('del',KEYS[1]) end return 0";
const publish =
  "if redis.call('get',KEYS[1])==ARGV[1] and redis.call('get',KEYS[2])==ARGV[2] then redis.call('psetex',KEYS[3],ARGV[3],ARGV[4]); redis.call('del',KEYS[2]); return 1 end return 0";
export const lifetimes: Record<string, number> = {
  products: 60,
  categories: 300,
  'inventory-stock': 5,
  'crm/report': 60,
  'statistics/forecast': 120,
  'statistics/executive-summary': 30,
};
export function cacheLifetime(seconds: number, empty: boolean) {
  return Math.floor(
    Math.min(seconds, empty ? 2 : seconds) * 1000 * (0.9 + Math.random() * 0.1),
  );
}

// No process-local truth for distributed reads. A generation change retires
// old entries and in-flight writers without a key scan.
export class SharedCache {
  private dirty = false;
  private pausedUntil = 0;
  readonly counts = {
    shared_hits: 0,
    shared_loads: 0,
    shared_errors: 0,
    shared_bypass: 0,
  };
  constructor(private readonly client: RedisMiniClient) {}
  private send(...args: string[]) {
    return this.client.command(args, 200);
  }
  private failed() {
    this.counts.shared_errors++;
    this.pausedUntil = Date.now() + 500;
  }
  async invalidate() {
    try {
      await this.send('SET', epoch, randomUUID());
      this.dirty = false;
    } catch {
      this.dirty = true;
      this.failed();
    }
  }
  async read<T>(
    key: string,
    seconds: number,
    loader: () => Promise<T>,
  ): Promise<T> {
    const bypass = () => {
      this.counts.shared_bypass++;
      return loader();
    };
    if (Date.now() < this.pausedUntil) return bypass();
    if (this.dirty) {
      await this.invalidate();
      if (this.dirty) return bypass();
    }
    const owner = randomUUID();
    let version: string, entry: string, lock: string;
    try {
      let generation = await this.send('GET', epoch);
      if (!generation) {
        await this.send('SET', epoch, randomUUID(), 'NX');
        generation = await this.send('GET', epoch);
      }
      if (typeof generation !== 'string') return bypass();
      version = generation;
      entry =
        'storepilot:v2:' +
        version +
        ':' +
        createHash('sha256').update(key).digest('hex');
      lock = entry + ':lock';
      for (let n = 0; ; n++) {
        const raw = await this.send('GET', entry);
        if (typeof raw === 'string') {
          const value = JSON.parse(raw) as T;
          this.counts.shared_hits++;
          return value;
        }
        if (n === 8) return bypass();
        if (
          await this.send(
            'EVAL',
            "if redis.call('exists',KEYS[1])==0 then return redis.call('set',KEYS[2],ARGV[1],'NX','PX','3000') end return false",
            '2',
            entry,
            lock,
            owner,
          )
        )
          break;
        await delay(15 + Math.random() * 20);
      }
    } catch {
      this.failed();
      return bypass();
    }
    this.counts.shared_loads++;
    let value: T;
    try {
      value = await loader();
    } catch (error) {
      await this.send('EVAL', release, '1', lock, owner).catch(() =>
        this.failed(),
      );
      throw error;
    }
    try {
      const empty = value === null || (Array.isArray(value) && !value.length);
      await this.send(
        'EVAL',
        publish,
        '3',
        epoch,
        lock,
        entry,
        version,
        owner,
        String(cacheLifetime(seconds, empty)),
        JSON.stringify(value),
      );
    } catch {
      this.failed();
    }
    return value;
  }
}
