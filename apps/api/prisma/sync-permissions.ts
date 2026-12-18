/**
 * Adds the new permissions of the catalog to an existing database and grants them to the system roles that get them by
 * default, without the side effects of the seed (it does not overwrite companies, branches, warehouses or role edits).
 * Safe to run again. Run it once after each deploy that brings new permission keys:
 *
 *   pnpm db:sync-permissions                     (local dev database)
 *   pnpm staging:db:sync-permissions             (local staging)
 *   Railway: from your PC against the public URL of the database, like the production seed (docs/deployment.md §3.5):
 *   pnpm tsx --tsconfig tsconfig.base.json --env-file=.env.production apps/api/prisma/sync-permissions.ts
 */
import { PrismaClient } from '@prisma/client';
import { syncPermissions } from '../src/common/access/permission-sync';

async function main(): Promise<void> {
  const prisma = new PrismaClient();
  try {
    const { addedKeys, grants, replacedKeys, replacementGrants } = await syncPermissions(prisma);
    if (replacedKeys.length > 0) console.log(`Replaced permissions (removed): ${replacedKeys.join(', ')} · ${replacementGrants} grants of their replacements created`);
    if (addedKeys.length === 0) {
      console.log('Permissions already up to date: nothing to add.');
      return;
    }
    console.log(`New permissions: ${addedKeys.join(', ')}`);
    for (const [role, count] of Object.entries(grants)) console.log(`  ${role}: ${count} grants created`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
