import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import type Redis from 'ioredis';
import { InjectRedis } from '../redis/redis.provider';
import { LayeredCache, type LayeredCacheOptions } from './layered-cache';

const CHANNEL = 'rs:cache:invalidate';

/**
 * Factory and invalidation bus of the `LayeredCache`s. Every cache created here announces its invalidations on a
 * Redis pub/sub channel, and a dedicated subscriber connection makes every replica drop the matching L1 entry.
 */
@Injectable()
export class CacheService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(CacheService.name);
  private readonly caches = new Map<string, LayeredCache<unknown>>();
  private subscriber: Redis | null = null;
  /** Id of this process, so it ignores its own broadcasts (it already dropped the entry). */
  private readonly origin = `${process.pid}-${Math.random().toString(36).slice(2)}`;

  constructor(@InjectRedis() private readonly redis: Redis) {}

  create<T>(options: Omit<LayeredCacheOptions<T>, 'redis'>): LayeredCache<T> {
    const cache = new LayeredCache<T>({ ...options, redis: this.redis });
    cache.broadcast = (message) => {
      this.redis.publish(CHANNEL, `${this.origin}\u0000${message}`).catch(() => undefined);
    };
    this.caches.set(options.name, cache as LayeredCache<unknown>);
    return cache;
  }

  async onModuleInit(): Promise<void> {
    try {
      this.subscriber = this.redis.duplicate();
      this.subscriber.on('error', () => undefined);
      this.subscriber.on('message', (_channel, payload: string) => {
        const [origin, name, key] = payload.split('\u0000');
        if (origin === this.origin) return;
        this.caches.get(name)?.dropLocal(key);
      });
      await this.subscriber.subscribe(CHANNEL);
    } catch (error) {
      this.logger.warn(`Cache invalidation channel unavailable, caches rely on their TTL: ${String(error)}`);
    }
  }

  async onModuleDestroy(): Promise<void> {
    await this.subscriber?.quit().catch(() => undefined);
  }
}
