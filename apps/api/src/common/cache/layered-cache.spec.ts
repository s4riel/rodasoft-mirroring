import { LayeredCache } from './layered-cache';

function fakeRedis() {
  const store = new Map<string, string>();
  return {
    store,
    get: jest.fn(async (k: string) => store.get(k) ?? null),
    set: jest.fn(async (k: string, v: string) => {
      store.set(k, v);
      return 'OK';
    }),
    del: jest.fn(async (k: string) => (store.delete(k) ? 1 : 0)),
    scan: jest.fn(async (_c: string, _m: string, pattern: string) => ['0', [...store.keys()].filter((k) => k.startsWith(pattern.slice(0, -1)))]),
    unlink: jest.fn(async (...keys: string[]) => keys.forEach((k) => store.delete(k))),
  };
}

describe('LayeredCache', () => {
  it('loads once and serves the next reads from L1', async () => {
    const cache = new LayeredCache<number>({ name: 't', ttlMs: 1000, maxEntries: 10 });
    const load = jest.fn(async () => 7);
    expect(await cache.get('a', load)).toBe(7);
    expect(await cache.get('a', load)).toBe(7);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('expires entries after the TTL', async () => {
    let now = 0;
    const cache = new LayeredCache<number>({ name: 't', ttlMs: 100, maxEntries: 10, now: () => now });
    const load = jest.fn(async () => 1);
    await cache.get('a', load);
    now = 101;
    await cache.get('a', load);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('evicts the least recently used entry beyond maxEntries', async () => {
    const cache = new LayeredCache<number>({ name: 't', ttlMs: 1000, maxEntries: 2 });
    const load = jest.fn(async () => 1);
    await cache.get('a', load);
    await cache.get('b', load);
    await cache.get('a', load); // a is now the most recent
    await cache.get('c', load); // evicts b
    expect(cache.size).toBe(2);
    load.mockClear();
    await cache.get('a', load);
    expect(load).not.toHaveBeenCalled();
    await cache.get('b', load);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('shares values through Redis between two processes and invalidates across them', async () => {
    const redis = fakeRedis();
    const a = new LayeredCache<number>({ name: 't', ttlMs: 1000, maxEntries: 10, redis: redis as never });
    const b = new LayeredCache<number>({ name: 't', ttlMs: 1000, maxEntries: 10, redis: redis as never });
    const load = jest.fn(async () => 5);
    await a.get('k', load);
    expect(await b.get('k', load)).toBe(5);
    expect(load).toHaveBeenCalledTimes(1);
    a.broadcast = (message) => b.dropLocal(message.split('\u0000')[1]); // what CacheService does through pub/sub
    await a.invalidate('k');
    expect(redis.store.size).toBe(0);
    expect(await b.get('k', async () => 6)).toBe(6);
  });

  it('invalidates everything and survives a Redis failure', async () => {
    const redis = fakeRedis();
    const cache = new LayeredCache<number>({ name: 't', ttlMs: 1000, maxEntries: 10, redis: redis as never });
    await cache.get('a', async () => 1);
    await cache.get('b', async () => 2);
    await cache.invalidate();
    expect(redis.store.size).toBe(0);
    expect(cache.size).toBe(0);
    redis.get.mockRejectedValueOnce(new Error('down'));
    expect(await cache.get('c', async () => 3)).toBe(3);
  });

  it('does not wait for a hanging Redis: the read times out, the write is not awaited and Redis is skipped for a while', async () => {
    let now = 0;
    const redis = fakeRedis();
    const never = () => new Promise<never>(() => undefined);
    redis.get.mockImplementation(never);
    redis.set.mockImplementation(never);
    const cache = new LayeredCache<number>({ name: 't', ttlMs: 60_000, maxEntries: 10, redis: redis as never, redisTimeoutMs: 20, redisBackoffMs: 1000, now: () => now });

    const started = Date.now();
    expect(await cache.get('a', async () => 1)).toBe(1);
    expect(Date.now() - started).toBeLessThan(1000);
    expect(redis.get).toHaveBeenCalledTimes(1);

    // within the backoff another miss goes straight to the loader
    expect(await cache.get('b', async () => 2)).toBe(2);
    expect(redis.get).toHaveBeenCalledTimes(1);
    expect(redis.set).toHaveBeenCalledTimes(0);

    // after the backoff Redis is tried again
    now = 1001;
    redis.get.mockImplementation(async () => null);
    redis.set.mockImplementation(async () => 'OK');
    expect(await cache.get('c', async () => 3)).toBe(3);
    expect(redis.get).toHaveBeenCalledTimes(2);
    expect(redis.set).toHaveBeenCalledTimes(1);
  });

  it('skips Redis for a while after a failed read', async () => {
    let now = 0;
    const redis = fakeRedis();
    redis.get.mockRejectedValueOnce(new Error('down'));
    const cache = new LayeredCache<number>({ name: 't', ttlMs: 60_000, maxEntries: 10, redis: redis as never, redisBackoffMs: 1000, now: () => now });
    expect(await cache.get('a', async () => 1)).toBe(1);
    expect(await cache.get('b', async () => 2)).toBe(2);
    expect(redis.get).toHaveBeenCalledTimes(1);
    now = 1001;
    expect(await cache.get('c', async () => 3)).toBe(3);
    expect(redis.get).toHaveBeenCalledTimes(2);
  });

  it('broadcasts invalidations', async () => {
    const cache = new LayeredCache<number>({ name: 't', ttlMs: 1000, maxEntries: 10 });
    const broadcast = jest.fn();
    cache.broadcast = broadcast;
    await cache.invalidate('k');
    expect(broadcast).toHaveBeenCalledWith('t\u0000k');
  });
});
