/** In-memory stand-in for the few ioredis commands the auth flows use (counters, locks, one-time codes), for specs without a Redis. */
export class FakeRedis {
  private readonly store = new Map<string, { value: string; expiresAt: number | null }>();

  private live(key: string) {
    const entry = this.store.get(key);
    if (entry && entry.expiresAt !== null && entry.expiresAt <= Date.now()) {
      this.store.delete(key);
      return undefined;
    }
    return entry;
  }

  async get(key: string) {
    return this.live(key)?.value ?? null;
  }

  async set(key: string, value: string, mode?: string, seconds?: number) {
    this.store.set(key, { value, expiresAt: mode === 'EX' && seconds ? Date.now() + seconds * 1000 : null });
    return 'OK';
  }

  async getdel(key: string) {
    const value = this.live(key)?.value ?? null;
    this.store.delete(key);
    return value;
  }

  async incr(key: string) {
    const next = Number(this.live(key)?.value ?? 0) + 1;
    const keep = this.live(key)?.expiresAt ?? null;
    this.store.set(key, { value: String(next), expiresAt: keep });
    return next;
  }

  async expire(key: string, seconds: number) {
    const entry = this.live(key);
    if (entry) entry.expiresAt = Date.now() + seconds * 1000;
    return entry ? 1 : 0;
  }

  async ttl(key: string) {
    const entry = this.live(key);
    if (!entry) return -2;
    return entry.expiresAt === null ? -1 : Math.ceil((entry.expiresAt - Date.now()) / 1000);
  }

  async del(...keys: string[]) {
    let removed = 0;
    for (const key of keys) if (this.store.delete(key)) removed += 1;
    return removed;
  }
}
