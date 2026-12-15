import { Prisma } from '@prisma/client';
import { Decimal, lastDayOfPeriod, type WithholdingRates } from '@rodasoft/domain';
import type { PrismaService, TenantTransaction } from '../../../common/prisma/prisma.service';
import type { SettingsService } from '../../../common/settings/settings.service';

export { WRITE_OPTIONS, dayOf } from '../banks/banks.shared';

/** One company-wide lock for the tax returns: filing, paying and reopening never interleave, so the F-200 carry-forward chain stays consistent. */
export async function lockTaxReturns(tx: TenantTransaction, companyId: string): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('tax-returns'), hashtext(${companyId}))`;
}

/** The withholding percentages of the settings, per kind of purchase. */
export async function loadWithholdingRates(settings: SettingsService, db?: Parameters<SettingsService['get']>[1]): Promise<WithholdingRates> {
  const [goodsIue, goodsIt, servicesIue, servicesIt] = await Promise.all([
    settings.get('accounting.withholdingGoodsIueRate', db),
    settings.get('accounting.withholdingGoodsItRate', db),
    settings.get('accounting.withholdingServicesIueRate', db),
    settings.get('accounting.withholdingServicesItRate', db),
  ]);
  return { GOODS: { iue: goodsIue, it: goodsIt }, SERVICES: { iue: servicesIue, it: servicesIt } };
}

type LedgerDb = Pick<PrismaService['tenant'], 'accountMapping' | 'journalLine'>;

/** What an account holds (debit − credit) up to a day, from the posted entries (and the reversed ones: their mirror is posted too). */
export async function accountBalanceAt(db: LedgerDb, role: string, upTo: string, exclude?: { sourceType: string; sourceId: string }): Promise<Decimal> {
  const mapping = await db.accountMapping.findFirst({ where: { role }, select: { accountId: true } });
  if (!mapping?.accountId) return Decimal.zero();
  const sums = await db.journalLine.aggregate({
    _sum: { debit: true, credit: true },
    where: {
      accountId: mapping.accountId,
      entry: { status: { in: ['POSTED', 'REVERSED'] }, date: { lte: new Date(`${upTo}T00:00:00Z`) }, ...(exclude ? { OR: [{ sourceType: null }, { NOT: { sourceType: exclude.sourceType, sourceId: exclude.sourceId } }] } : {}) },
    },
  });
  return Decimal.of((sums._sum.debit ?? new Prisma.Decimal(0)).toFixed(2)).sub(Decimal.of((sums._sum.credit ?? new Prisma.Decimal(0)).toFixed(2)));
}

/** What an account was credited in a month by entries that are not tax returns (the IT accrued by the sales). */
export async function accruedCredit(db: LedgerDb, role: string, period: string): Promise<Decimal> {
  const mapping = await db.accountMapping.findFirst({ where: { role }, select: { accountId: true } });
  if (!mapping?.accountId) return Decimal.zero();
  const sums = await db.journalLine.aggregate({
    _sum: { debit: true, credit: true },
    where: {
      accountId: mapping.accountId,
      entry: { status: { in: ['POSTED', 'REVERSED'] }, period, OR: [{ sourceType: null }, { sourceType: { not: 'TAX_RETURN' } }] },
    },
  });
  return Decimal.of((sums._sum.credit ?? new Prisma.Decimal(0)).toFixed(2)).sub(Decimal.of((sums._sum.debit ?? new Prisma.Decimal(0)).toFixed(2)));
}

export { lastDayOfPeriod };
