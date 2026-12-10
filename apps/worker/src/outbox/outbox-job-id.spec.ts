import { outboxJobId } from './outbox-job-id';

describe('outboxJobId', () => {
  it('carries the database name, so two databases on one Redis never share a job id', () => {
    const dev = outboxJobId('postgresql://rodasoft:rodasoft@localhost:5432/rodasoft', 1n);
    const e2e = outboxJobId('postgresql://rodasoft:rodasoft@localhost:5432/rodasoft_e2e?schema=public', 1n);

    expect(dev).toBe('outbox-rodasoft-1');
    expect(e2e).toBe('outbox-rodasoft_e2e-1');
  });

  it('is stable for the same database and event, which is what deduplicates a republished event', () => {
    const url = 'postgresql://u:p@db:5432/prod';
    expect(outboxJobId(url, 42n)).toBe(outboxJobId(url, '42'));
  });

  it('keeps characters BullMQ uses in its keys out of the id', () => {
    expect(outboxJobId('postgresql://u:p@db:5432/odd%3Aname', 7)).toBe('outbox-odd_name-7');
  });

  it('falls back to a fixed name when the URL cannot be read', () => {
    expect(outboxJobId('not a url', 3)).toBe('outbox-default-3');
  });
});
