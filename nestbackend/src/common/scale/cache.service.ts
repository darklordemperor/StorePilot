import { SharedCache } from './shared-cache';
import { Injectable, Logger } from '@nestjs/common';
import { RedisMiniClient } from './redis-client';

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

@Injectable()
export class CacheService {
  private readonly logger = new Logger(CacheService.name);
  private readonly store = new Map<string, CacheEntry<unknown>>();
  private readonly maxEntries = Math.max(
    50,
    Number(process.env.CACHE_MAX_ENTRIES) || 500,
  );
  private readonly redis: RedisMiniClient | null;
  private sharedCleanup: Promise<unknown> = Promise.resolve();
  private readonly pending = new Map<string, Promise<unknown>>();
  private joined = 0;
  private readonly events = {
    l1_hits: 0,
    l2_hits: 0,
    l2_misses: 0,
    evictions: 0,
    invalidations: 0,
    removed: 0,
    read_errors: 0,
    write_errors: 0,
    invalidation_errors: 0,
    loads: 0,
  };
  private hits = 0;
  private misses = 0;

  readonly shared?: SharedCache;
  constructor() {
    const redisUrl = process.env.REDIS_URL?.trim();
    this.redis =
      redisUrl && process.env.NODE_ENV !== 'test'
        ? new RedisMiniClient(redisUrl)
        : null;
    if (this.redis) this.shared = new SharedCache(this.redis);
  }

  get<T>(key: string): T | undefined {
    const entry = this.store.get(key);
    if (!entry) {
      this.misses += 1;
      return undefined;
    }
    if (Date.now() >= entry.expiresAt) {
      this.store.delete(key);
      this.misses += 1;
      return undefined;
    }
    // Refresh LRU order
    this.store.delete(key);
    this.store.set(key, entry);
    this.hits += 1;
    this.events.l1_hits++;
    return entry.value as T;
  }

  set<T>(key: string, value: T, ttlMs = 15_000): void {
    if (this.store.has(key)) {
      this.store.delete(key);
    } else if (this.store.size >= this.maxEntries) {
      const first = this.store.keys().next();
      if (!first.done) {
        this.store.delete(first.value);
        this.events.evictions++;
      }
    }
    this.store.set(key, { value, expiresAt: Date.now() + ttlMs });
  }

  async getOrSet<T>(
    key: string,
    ttlMs: number,
    loader: () => Promise<T>,
  ): Promise<T> {
    if (this.shared) return this.shared.read(key, ttlMs / 1000, loader);
    const existing = this.pending.get(key);
    if (existing) {
      this.joined++;
      return existing as Promise<T>;
    }
    const cached = this.get<T>(key);
    if (cached !== undefined) return cached;
    const current = () => this.pending.get(key) === work;
    const work: Promise<T> = Promise.resolve().then(() =>
      this.load(key, ttlMs, loader, current),
    );
    this.pending.set(key, work);
    try {
      return await work;
    } finally {
      if (current()) this.pending.delete(key);
    }
  }

  private async load<T>(
    key: string,
    ttlMs: number,
    loader: () => Promise<T>,
    current: () => boolean,
  ): Promise<T> {
    if (this.redis) {
      try {
        await this.sharedCleanup;
        const raw = await this.redis.get(key);
        if (raw !== null) {
          const parsed = JSON.parse(raw) as T;
          if (current()) this.set(key, parsed, ttlMs);
          this.hits += 1;
          this.events.l2_hits++;
          return parsed;
        }
        this.events.l2_misses++;
      } catch {
        this.events.read_errors++;
        this.logger.debug('Redis read failed, loading from source');
      }
    }
    this.events.loads++;
    const fresh = await loader();
    if (!current()) return fresh;
    this.set(key, fresh, ttlMs);
    if (this.redis) {
      const redis = this.redis;
      this.sharedCleanup = this.sharedCleanup
        .then(() => redis.setPx(key, JSON.stringify(fresh), ttlMs))
        .catch(() => {
          this.events.write_errors++;
        });
    }
    return fresh;
  }

  invalidatePrefix(prefix: string): number {
    if (this.shared) {
      this.sharedCleanup = this.shared.invalidate();
    } else if (this.redis) {
      const redis = this.redis;
      this.sharedCleanup = this.sharedCleanup
        .then(() => redis.delByPrefix(prefix))
        .catch(() => {
          this.events.invalidation_errors++;
        });
    }
    return this.invalidateLocal(prefix);
  }

  /** Resolves when the last `invalidatePrefix` also reached Redis. */
  async whenInvalidated(): Promise<void> {
    await this.sharedCleanup;
  }

  /** Clears this process only, for when another server already cleared Redis. */
  invalidateLocal(prefix: string): number {
    for (const key of this.pending.keys()) {
      if (key.startsWith(prefix)) this.pending.delete(key);
    }
    let removed = 0;
    for (const key of this.store.keys()) {
      if (key.startsWith(prefix)) {
        this.store.delete(key);
        removed += 1;
      }
    }
    this.events.invalidations++;
    this.events.removed += removed;
    return removed;
  }

  clear(): void {
    this.events.invalidations++;
    this.events.removed += this.store.size;
    this.pending.clear();
    this.store.clear();
    if (this.shared) {
      this.sharedCleanup = this.shared.invalidate();
    } else if (this.redis) {
      const redis = this.redis;
      this.sharedCleanup = this.sharedCleanup
        .then(() => redis.delByPrefix(''))
        .catch(() => {
          this.events.invalidation_errors++;
        });
    }
  }

  async snapshot() {
    const values: Record<string, number> = {
      ...this.events,
      ...this.shared?.counts,
      joined: this.joined,
      l1_misses: this.misses + (this.shared?.counts.shared_loads ?? 0),
      pending: this.pending.size,
      redis_enabled: Number(!!this.redis),
      redis_up: 0,
    };
    if (!this.redis) return values;
    try {
      const info = await this.redis.command(['INFO'], 500);
      if (typeof info === 'string') {
        for (const key of [
          'used_memory',
          'maxmemory',
          'evicted_keys',
          'connected_clients',
        ]) {
          const value = new RegExp('^' + key + ':([0-9]+)', 'm').exec(
            info,
          )?.[1];
          if (value) values['redis_' + key] = Number(value);
        }
        values.redis_up = 1;
      }
    } catch {
      /* INFO may be disabled by the Redis ACL. */
    }
    return values;
  }

  stats() {
    return {
      size: this.store.size,
      maxEntries: this.maxEntries,
      hits: this.hits + (this.shared?.counts.shared_hits ?? 0),
      joined: this.joined,
      misses: this.misses,
      backend: this.redis ? 'redis+memory' : 'memory',
    };
  }
}
