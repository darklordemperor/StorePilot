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
  private hits = 0;
  private misses = 0;

  constructor() {
    const redisUrl = process.env.REDIS_URL?.trim();
    this.redis =
      redisUrl && process.env.NODE_ENV !== 'test'
        ? new RedisMiniClient(redisUrl)
        : null;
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
    return entry.value as T;
  }

  set<T>(key: string, value: T, ttlMs = 15_000): void {
    if (this.store.has(key)) {
      this.store.delete(key);
    } else if (this.store.size >= this.maxEntries) {
      const first = this.store.keys().next();
      if (!first.done) {
        this.store.delete(first.value);
      }
    }
    this.store.set(key, { value, expiresAt: Date.now() + ttlMs });
  }

  async getOrSet<T>(
    key: string,
    ttlMs: number,
    loader: () => Promise<T>,
  ): Promise<T> {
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
          return parsed;
        }
      } catch (err) {
        this.logger.debug(
          `Redis L2 cache read fallback: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }
    const fresh = await loader();
    if (!current()) return fresh;
    this.set(key, fresh, ttlMs);
    if (this.redis) {
      const redis = this.redis;
      this.sharedCleanup = this.sharedCleanup
        .then(() => redis.setPx(key, JSON.stringify(fresh), ttlMs))
        .catch(() => {
          // Fallback silently to L1 memory cache
        });
    }
    return fresh;
  }

  invalidatePrefix(prefix: string): number {
    if (this.redis) {
      const redis = this.redis;
      this.sharedCleanup = this.sharedCleanup
        .then(() => redis.delByPrefix(prefix))
        .catch(() => {
          // Ignore transient Redis cleanup errors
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
    return removed;
  }

  clear(): void {
    this.pending.clear();
    this.store.clear();
    if (this.redis) {
      const redis = this.redis;
      this.sharedCleanup = this.sharedCleanup
        .then(() => redis.delByPrefix(''))
        .catch(() => {
          // Ignore transient Redis cleanup errors
        });
    }
  }

  stats() {
    return {
      size: this.store.size,
      maxEntries: this.maxEntries,
      hits: this.hits,
      joined: this.joined,
      misses: this.misses,
      backend: this.redis ? 'redis+memory' : 'memory',
    };
  }
}
