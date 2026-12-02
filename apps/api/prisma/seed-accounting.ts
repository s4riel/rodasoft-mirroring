/**
 * Accounting seed (HU-CON-07, 09): the standard Bolivian chart, the current fiscal year with its periods, one cost center per branch and the default
 * account of each posting role. It is the same code the API uses to provision a company (`provision-accounting.ts`), so the seed, a new company and the
 * backfill of existing companies cannot drift apart. Idempotent: run it as often as needed; it only fills what is missing.
 *
 * Backfill for companies that already exist (staging, production): `pnpm accounting:provision` (see docs/deployment.md).
 */
import type { PrismaClient } from '@prisma/client';
import { provisionAccounting, type ProvisionResult } from '../src/modules/accounting/provisioning/provision-accounting';

export async function seedAccounting(prisma: PrismaClient, companyId: string): Promise<ProvisionResult> {
  return provisionAccounting(prisma, companyId);
}

/** Provisions every company of the database (the backfill). */
export async function provisionAllCompanies(prisma: PrismaClient): Promise<Record<string, ProvisionResult>> {
  const result: Record<string, ProvisionResult> = {};
  for (const company of await prisma.company.findMany({ select: { id: true, slug: true } })) {
    result[company.slug] = await seedAccounting(prisma, company.id);
  }
  return result;
}
