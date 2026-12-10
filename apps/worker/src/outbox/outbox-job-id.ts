/**
 * BullMQ job id of an outbox event: `outbox-<database>-<id>`.
 *
 * The id deduplicates (a worker that crashes between publishing and marking the row publishes it
 * again, and BullMQ ignores the second add), and completed jobs are kept for 7 days (`queues.ts`).
 * Outbox ids are a sequence of each database, so a new database (tests, a restored backup, a
 * second environment) starts again at 1: with `outbox-<id>` alone its events would collide with the
 * kept jobs of another database on the same Redis and be dropped silently. The database name keeps
 * them apart and changes nothing for a single database.
 */
export function outboxJobId(databaseUrl: string, id: bigint | number | string): string {
  return `outbox-${databaseName(databaseUrl)}-${id}`;
}

function databaseName(databaseUrl: string): string {
  try {
    const name = decodeURIComponent(new URL(databaseUrl).pathname.replace(/^\//, ''));
    // BullMQ uses ":" to build its keys
    return name.replace(/[^A-Za-z0-9_.-]/g, '_') || 'default';
  } catch {
    return 'default';
  }
}
