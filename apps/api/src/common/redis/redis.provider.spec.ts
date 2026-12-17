import { describeRedisTarget } from './redis.provider';

describe('describeRedisTarget', () => {
  it.each([
    ['redis://default:secret@redis.railway.internal:6379', 'redis://redis.railway.internal:6379/0'],
    ['rediss://user:pw@host.example:4321/2?family=0', 'rediss://host.example:4321/2 family=0'],
    ['redis://localhost', 'redis://localhost:6379/0'],
    ['', '(REDIS_URL empty: ioredis falls back to localhost:6379)'],
    [undefined, '(REDIS_URL empty: ioredis falls back to localhost:6379)'],
    ['"redis://x:6379"', '(REDIS_URL is not a valid URL)'],
  ])('%s -> %s', (url, expected) => {
    expect(describeRedisTarget(url)).toBe(expected);
  });

  it('never includes the password', () => {
    expect(describeRedisTarget('redis://default:s3cr3t@h:6379')).not.toContain('s3cr3t');
  });
});
