/**
 * Backfill for the companies that already exist (HU-CON-07, 09): gives each one the chart, the current fiscal year, the cost centers and the default
 * mappings it lacks. Safe to run again. Run it once after deploying the accounting foundations: `pnpm accounting:provision`
 * (staging: `pnpm staging:accounting:provision`).
 */
import { PrismaClient } from '@prisma/client';
import { provisionAllCompanies } from './seed-accounting';

async function main(): Promise<void> {
  const prisma = new PrismaClient();
  try {
    const result = await provisionAllCompanies(prisma);
    for (const [slug, counts] of Object.entries(result)) {
      console.log(`${slug}: ${counts.accounts} accounts, ${counts.fiscalYears} fiscal years, ${counts.costCenters} cost centers, ${counts.mappings} mappings created`);
    }
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
