import type Redis from 'ioredis';

export interface LayeredCacheOptions<T> {
  /** Namespace; becomes the Redis key prefix `rs:cache:<name>:`. */
  name: string;
  /** How long a value lives (both layers). */
  ttlMs: number;
  /** L1 capacity: the least recently used entry is evicted beyond it. */
  maxEntries: number;
  /** Redis connection; without it the cache is process-local only (unit tests, Redis down). */
  redis?: Redis | null;
  /** Longest wait for a Redis read; past it the read counts as a miss (default 150 ms). */
  redisTimeoutMs?: number;
  /** After a Redis failure or timeout, how long the cache skips Redis and uses L1 + the loader only (default 5 s). */
  redisBackoffMs?: number;
  serialize?: (value: T) => string;
  deserialize?: (raw: string) => T;
  now?: () => number;
}

const REDIS_TIMEOUT_MS = 150;
const REDIS_BACKOFF_MS = 5_000;

interface Entry<T> {
  value: T;
  expiresAt: number;
}

/**
 * Two-layer cache. L1 is a bounded LRU in the process (microseconds, no network), L2 is Redis (shared by every
 * API replica). A miss in both calls `load` and fills both. Redis failures never fail a read: the cache degrades to
 * L1 + the loader. A slow Redis never slows a request either: a read waits at most `redisTimeoutMs`, writes are not
 * awaited, and after a failure Redis is skipped for `redisBackoffMs` instead of being retried on every miss. Cross-replica invalidation is `invalidate()` (deletes the L2 key) plus a pub/sub message that
 * makes every process drop its L1 entry (see `CacheService`).
 */
export class LayeredCache<T> {
  private readonly l1 = new Map<string, Entry<T>>();
  /** Until when Redis is skipped after a failure or a timeout. */
  private redisSkippedUntil = 0;
  private readonly now: () => number;
  private readonly serialize: (value: T) => string;
  private readonly deserialize: (raw: string) => T;
  /** Set by `CacheService` to broadcast an invalidation to the other replicas. */
  broadcast: ((message: string) => void) | null = null;

  constructor(private readonly options: LayeredCacheOptions<T>) {
    this.now = options.now ?? Date.now;
    this.serialize = options.serialize ?? ((value) => JSON.stringify(value));
    this.deserialize = options.deserialize ?? ((raw) => JSON.parse(raw) as T);
  }

  get size(): number {
    return this.l1.size;
  }

  private redisKey(key: string): string {
    return `rs:cache:${this.options.name}:${key}`;
  }

  async get(key: string, load: () => Promise<T>): Promise<T> {
    const hit = this.l1.get(key);
    if (hit && hit.expiresAt > this.now()) {
      // refresh recency: Map keeps insertion order, so re-inserting makes it the newest
      this.l1.delete(key);
      this.l1.set(key, hit);
      return hit.value;
    }
    if (hit) this.l1.delete(key);

    const fromRedis = await this.readRedis(key);
    if (fromRedis !== undefined) {
      this.setL1(key, fromRedis);
      return fromRedis;
    }
    const value = await load();
    this.setL1(key, value);
    this.writeRedis(key, value);
    return value;
  }

  /** Drops one key (or everything) here, in Redis and, through the broadcast, in every other process. */
  async invalidate(key?: string): Promise<void> {
    this.dropLocal(key);
    this.broadcast?.(key === undefined ? `${this.options.name}\u0000*` : `${this.options.name}\u0000${key}`);
    const redis = this.options.redis;
    if (!redis) return;
    try {
      if (key !== undefined) await redis.del(this.redisKey(key));
      else {
        let cursor = '0';
        do {
          const [next, keys] = await redis.scan(cursor, 'MATCH', `${this.redisKey('')}*`, 'COUNT', 200);
          cursor = next;
          if (keys.length) await redis.unlink(...keys);
        } while (cursor !== '0');
      }
    } catch {
      // Redis down: the TTL bounds how long another replica can serve the old value
    }
  }

  /** Called when another replica announced an invalidation. */
  dropLocal(key?: string): void {
    if (key === undefined || key === '*') this.l1.clear();
    else this.l1.delete(key);
  }

  private setL1(key: string, value: T): void {
    this.l1.delete(key);
    this.l1.set(key, { value, expiresAt: this.now() + this.options.ttlMs });
    while (this.l1.size > this.options.maxEntries) {
      const oldest = this.l1.keys().next().value;
      if (oldest === undefined) break;
      this.l1.delete(oldest);
    }
  }

  /** Redis, unless there is none or it failed a moment ago. */
  private usableRedis(): Redis | null {
    const redis = this.options.redis;
    return redis && this.now() >= this.redisSkippedUntil ? redis : null;
  }

  private redisFailed(): void {
    this.redisSkippedUntil = this.now() + (this.options.redisBackoffMs ?? REDIS_BACKOFF_MS);
  }

  private async readRedis(key: string): Promise<T | undefined> {
    const redis = this.usableRedis();
    if (!redis) return undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<'timeout'>((resolve) => {
      timer = setTimeout(() => resolve('timeout'), this.options.redisTimeoutMs ?? REDIS_TIMEOUT_MS);
    });
    try {
      const raw = await Promise.race([redis.get(this.redisKey(key)), timeout]);
      if (raw === 'timeout') {
        this.redisFailed();
        return undefined;
      }
      return raw === null ? undefined : this.deserialize(raw);
    } catch {
      this.redisFailed();
      return undefined;
    } finally {
      clearTimeout(timer);
    }
  }

  /** Not awaited by the read: filling L2 is best effort and must not delay the response. */
  private writeRedis(key: string, value: T): void {
    const redis = this.usableRedis();
    if (!redis) return;
    redis.set(this.redisKey(key), this.serialize(value), 'PX', this.options.ttlMs).catch(() => this.redisFailed());
  }
}
