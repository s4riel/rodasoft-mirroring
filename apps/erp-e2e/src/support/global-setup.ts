/**
 * Runs once before the suite. The specs write to Postgres through Prisma (setup and cleanup in `beforeAll`), and several wipe whole tables
 * of the demo company (journal sequences, customers, adjustments). Pointed at the development database they destroy its data, so the suite
 * refuses to start unless `DATABASE_URL` is set explicitly and names an e2e database (`rodasoft_e2e`, `rodasoft_e2e_<anything>`).
 * Prisma would otherwise fall back to the `.env` of the main checkout, which is the development database.
 *
 * `pnpm e2e:db` prepares such a database and `pnpm e2e` runs the suite against it (see docs/testing.md).
 */
export const E2E_DATABASE = /^rodasoft_e2e(_[a-z0-9_]+)?$/;

export function databaseName(url: string): string {
  try {
    return new URL(url).pathname.replace(/^\//, '');
  } catch {
    return '';
  }
}

export default function globalSetup(): void {
  const url = process.env['DATABASE_URL'];
  const name = url ? databaseName(url) : '';
  if (!E2E_DATABASE.test(name)) {
    throw new Error(
      [
        url
          ? `The e2e suite refuses to run on the database "${name || url}": it writes and deletes data of the demo company.`
          : 'DATABASE_URL is not set: Prisma would use the development database of .env.',
        'Prepare an e2e database and run against it:',
        '  pnpm e2e:db            (creates rodasoft_e2e, migrates and seeds it, empties its Redis index)',
        '  pnpm e2e               (starts nothing: run the API, worker and ERP first, see docs/testing.md)',
        'Or set DATABASE_URL to postgresql://…/rodasoft_e2e_<name> yourself.',
      ].join('\n'),
    );
  }
}
