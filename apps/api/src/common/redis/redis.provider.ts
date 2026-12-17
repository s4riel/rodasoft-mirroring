import { Inject, Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Redis from 'ioredis';
import type { Env } from '../../config/env';

export const REDIS = Symbol('REDIS');
export const InjectRedis = () => Inject(REDIS);

/** How often a repeated connection error is logged again. */
const ERROR_LOG_INTERVAL_MS = 60_000;

@Injectable()
export class RedisLifecycle implements OnModuleDestroy {
  constructor(@InjectRedis() private readonly redis: Redis) {}
  async onModuleDestroy() {
    await this.redis.quit().catch(() => undefined);
  }
}

/** `host:port/db` of a Redis URL, without user or password, for the logs. An empty or unparsable value is reported as such. */
export function describeRedisTarget(url: string | undefined): string {
  if (!url?.trim()) return '(REDIS_URL empty: ioredis falls back to localhost:6379)';
  try {
    const u = new URL(url.trim());
    const db = u.pathname.replace(/^\//, '') || '0';
    const family = u.searchParams.get('family');
    return `${u.protocol}//${u.hostname}:${u.port || '6379'}/${db}${family ? ` family=${family}` : ''}`;
  } catch {
    return '(REDIS_URL is not a valid URL)';
  }
}

export const redisProvider = {
  provide: REDIS,
  inject: [ConfigService],
  useFactory: (config: ConfigService<Env, true>) => {
    const logger = new Logger('Redis');
    const url = config.get('REDIS_URL');
    const target = describeRedisTarget(url);
    logger.log(`Redis target ${target}`);
    const redis = new Redis(url, { lazyConnect: true, maxRetriesPerRequest: 3 });
    // without a listener ioredis prints "Unhandled error event" with no hint of where it was connecting
    let lastLoggedAt = 0;
    redis.on('error', (error: Error & { code?: string; errors?: (Error & { address?: string; port?: number })[] }) => {
      const now = Date.now();
      if (now - lastLoggedAt < ERROR_LOG_INTERVAL_MS) return;
      lastLoggedAt = now;
      const tried = error.errors?.map((e) => `${e.address ?? '?'}:${e.port ?? '?'}`).join(', ');
      logger.warn(`Cannot reach Redis at ${target}: ${error.code ?? error.message}${tried ? ` (tried ${tried})` : ''}`);
    });
    redis.on('ready', () => logger.log(`Redis connected at ${target}`));
    return redis;
  },
};
