import type { Prisma } from '@prisma/client';
import { needsDepreciation, type DepreciableAsset, type DepreciationCloseFacts, type LedgerAccountRef } from '@rodasoft/domain';
import type { PrismaService, TenantTransaction } from '../../../common/prisma/prisma.service';
import { accountingErrors } from '../accounting.errors';

export { WRITE_OPTIONS, dayOf } from '../banks/banks.shared';

/** What the depreciation of an asset reads: its category and the lines of the posted runs. */
export const ASSET_WITH_LINES = {
  category: true,
  runLines: { where: { run: { status: 'POSTED' } }, select: { amount: true, run: { select: { period: true } } } },
} satisfies Prisma.FixedAssetInclude;

export type AssetWithLines = Prisma.FixedAssetGetPayload<{ include: typeof ASSET_WITH_LINES }>;

export const dayText = (date: Date): string => date.toISOString().slice(0, 10);

/** The pure view of a stored asset. */
export function toDepreciable(row: AssetWithLines): DepreciableAsset {
  return {
    id: row.id,
    acquisitionValue: row.acquisitionValue.toFixed(2),
    residualValue: row.residualValue.toFixed(2),
    ratePercent: row.category.ratePercent.toFixed(2),
    depreciable: row.category.depreciable,
    startPeriod: row.depreciationStartPeriod,
    accumulatedAtStart: row.accumulatedAtStart.toFixed(2),
    posted: row.runLines.map((line) => ({ period: line.run.period, amount: line.amount.toFixed(2) })),
    status: row.status,
    disposedAt: row.disposedAt ? dayText(row.disposedAt) : null,
  };
}

/** One company-wide lock: depreciation runs, cancellations and disposals of assets never interleave (taken before the accounting-period lock). */
export async function lockDepreciation(tx: TenantTransaction, companyId: string): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('depreciation'), hashtext(${companyId}))`;
}

export const ledgerRef = (account: { id: string; code: string; name: string } | null | undefined): LedgerAccountRef | null => (account ? { id: account.id, code: account.code, name: account.name } : null);

/** An active account that accepts entries of this company; refuses otherwise. */
export async function requirePostableAccount(tx: Pick<PrismaService['tenant'], 'account'>, id: string): Promise<{ id: string; code: string; name: string }> {
  const account = await tx.account.findFirst({ where: { id }, select: { id: true, code: true, name: true, isPostable: true, status: true } });
  if (!account) throw accountingErrors.accountNotFound();
  if (!account.isPostable || account.status !== 'ACTIVE') throw accountingErrors.assetAccountInvalid();
  return account;
}

/** The depreciation facts of the close checklist, for several months in two queries. */
export async function depreciationFacts(db: Pick<PrismaService['tenant'], 'fixedAsset' | 'depreciationRun'>, periods: readonly string[]): Promise<Map<string, DepreciationCloseFacts>> {
  const [assets, runs] = await Promise.all([
    db.fixedAsset.findMany({ where: { category: { depreciable: true } }, include: ASSET_WITH_LINES }),
    db.depreciationRun.findMany({ where: { period: { in: [...periods] }, status: 'POSTED' }, select: { period: true } }),
  ]);
  const posted = new Set(runs.map((run) => run.period));
  const depreciables = assets.map(toDepreciable);
  return new Map(periods.map((period): [string, DepreciationCloseFacts] => [period, { depreciableAssets: depreciables.filter((asset) => needsDepreciation(asset, period)).length, posted: posted.has(period) }]));
}
