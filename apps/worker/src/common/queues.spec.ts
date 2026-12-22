import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { OUTBOX_ROUTES } from './queues';

/** The event types the API can publish, read from its `OutboxType` union (the worker cannot import from the API). */
function publishedTypes(): string[] {
  const source = readFileSync(join(__dirname, '../../../api/src/common/outbox/outbox.service.ts'), 'utf8');
  const start = source.indexOf('export type OutboxType');
  const union = source.slice(start, source.indexOf(';', start));
  return [...union.matchAll(/^\s*\|\s*'([^']+)'/gm)].map((match) => match[1]);
}

describe('OUTBOX_ROUTES', () => {
  it('has a queue for every event the API publishes, or the relay would retry it forever', () => {
    const types = publishedTypes();
    expect(types).toContain('sales.order.created');
    expect(types.filter((type) => !OUTBOX_ROUTES[type])).toEqual([]);
  });
});
