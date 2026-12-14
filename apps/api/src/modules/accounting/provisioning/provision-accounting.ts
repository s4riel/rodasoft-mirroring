/**
 * Gives a company what accounting needs to start (HU-CON-07, 09): the standard chart, the current fiscal year with its periods, one cost center per
 * branch and the default account of every posting role. Idempotent: it only fills what is missing, and never touches a chart the accountant imported.
 * Takes an unscoped Prisma client (or transaction) and the company id, so the seed, a backfill script and the API all use the same code.
 */
import type { Prisma, PrismaClient } from '@prisma/client';
import {
  ASSET_DISPOSAL_ACCOUNT_CODES,
  TAX_ACCOUNT_CODES,
  BOLIVIAN_CHART_OF_ACCOUNTS,
  DS24051_CATEGORIES,
  DEFAULT_ACCOUNT_MAPPINGS,
  cashRegisterRole,
  fiscalYearOfDay,
  fiscalYearRange,
  laPazToday,
  paymentAccountRole,
  periodsOfFiscalYear,
  parentCodeOf,
  settingOrDefault,
} from '@rodasoft/domain';
import { randomUUID } from 'node:crypto';

type Db = PrismaClient | Prisma.TransactionClient;

export interface ProvisionResult {
  accounts: number;
  fiscalYears: number;
  costCenters: number;
  mappings: number;
  assetCategories: number;
}

const asDate = (day: string): Date => new Date(`${day}T00:00:00.000Z`);
const levelOf = (code: string): number => code.split('.').length;

export async function provisionAccounting(db: Db, companyId: string, now: Date = new Date()): Promise<ProvisionResult> {
  const result: ProvisionResult = { accounts: 0, fiscalYears: 0, costCenters: 0, mappings: 0, assetCategories: 0 };
  const setting = async <K extends 'accounting.fiscalYearEnd'>(key: K) =>
    settingOrDefault(key, (await db.companySetting.findFirst({ where: { companyId, key }, select: { value: true } }))?.value);

  // 1. the chart, only for a company that has none
  if ((await db.account.count({ where: { companyId } })) === 0) {
    const ids = new Map<string, string>();
    for (let level = 1; level <= 5; level++) {
      const rows = BOLIVIAN_CHART_OF_ACCOUNTS.filter((account) => levelOf(account.code) === level);
      if (rows.length === 0) continue;
      await db.account.createMany({
        data: rows.map((account) => {
          const id = randomUUID();
          ids.set(account.code, id);
          const parent = parentCodeOf(account.code);
          return {
            id,
            companyId,
            code: account.code,
            name: account.name,
            level,
            parentId: parent ? (ids.get(parent) ?? null) : null,
            type: account.type,
            nature: account.nature,
            isPostable: account.postable,
            currency: account.currency,
            requiresParty: account.requiresParty,
            requiresCostCenter: account.requiresCostCenter,
            cashFlowClass: account.cashFlowClass,
            statementSection: account.statementSection,
          };
        }),
      });
      result.accounts += rows.length;
    }
  }

  // 2. the current fiscal year, only for a company that has none
  if ((await db.fiscalYear.count({ where: { companyId } })) === 0) {
    const yearEnd = await setting('accounting.fiscalYearEnd');
    const year = fiscalYearOfDay(yearEnd, laPazToday(now));
    const range = fiscalYearRange(yearEnd, year);
    await db.fiscalYear.create({
      data: {
        companyId,
        year,
        startDate: asDate(range.startDate),
        endDate: asDate(range.endDate),
        periods: {
          create: periodsOfFiscalYear(yearEnd, year).map((period) => ({ companyId, period: period.period, startDate: asDate(period.startDate), endDate: asDate(period.endDate) })),
        },
      },
    });
    result.fiscalYears = 1;
  }

  // 3. one cost center per active branch (decision #68)
  const branches = await db.branch.findMany({ where: { companyId, status: 'ACTIVE' }, select: { id: true, code: true, name: true }, orderBy: { code: 'asc' } });
  const withCenter = new Set((await db.costCenter.findMany({ where: { companyId, branchId: { not: null } }, select: { branchId: true } })).map((row) => row.branchId));
  for (const branch of branches.filter((entry) => !withCenter.has(entry.id))) {
    const base = `CC-${String(branch.code).padStart(2, '0')}`;
    const code = (await db.costCenter.count({ where: { companyId, code: base } })) === 0 ? base : `${base}-${branch.id.slice(0, 4)}`;
    await db.costCenter.create({ data: { companyId, code, name: branch.name, branchId: branch.id } });
    result.costCenters += 1;
  }

  // 3b. the accounts the fixed-assets (HU-CON-30) and taxes (HU-CON-25, 27) modules added to the standard chart, for a company that already had its chart
  for (const code of [...Object.values(ASSET_DISPOSAL_ACCOUNT_CODES), ...Object.values(TAX_ACCOUNT_CODES)]) {
    const seed = BOLIVIAN_CHART_OF_ACCOUNTS.find((account) => account.code === code);
    if (!seed || (await db.account.count({ where: { companyId, code } })) > 0) continue;
    const parentCode = parentCodeOf(code);
    const parent = parentCode ? await db.account.findFirst({ where: { companyId, code: parentCode }, select: { id: true } }) : null;
    if (!parent) continue;
    await db.account.create({
      data: { companyId, code, name: seed.name, level: levelOf(code), parentId: parent.id, type: seed.type, nature: seed.nature, isPostable: seed.postable, currency: seed.currency, requiresParty: seed.requiresParty, requiresCostCenter: seed.requiresCostCenter, cashFlowClass: seed.cashFlowClass },
    });
    result.accounts += 1;
  }

  // 4. the default account of each role that has no row yet
  const accounts = new Map((await db.account.findMany({ where: { companyId, isPostable: true, status: 'ACTIVE' }, select: { id: true, code: true } })).map((row) => [row.code, row.id]));
  const existing = new Set((await db.accountMapping.findMany({ where: { companyId }, select: { role: true } })).map((row) => row.role));
  const wanted: { role: string; code: string }[] = Object.entries(DEFAULT_ACCOUNT_MAPPINGS).map(([role, code]) => ({ role, code }));
  for (const register of await db.cashRegister.findMany({ where: { companyId, status: 'ACTIVE' }, select: { id: true } })) {
    wanted.push({ role: cashRegisterRole(register.id), code: DEFAULT_ACCOUNT_MAPPINGS['cash.default'] as string });
  }
  for (const account of await db.paymentAccount.findMany({ where: { companyId, status: 'ACTIVE' }, select: { id: true, currency: true } })) {
    wanted.push({ role: paymentAccountRole(account.id), code: DEFAULT_ACCOUNT_MAPPINGS[account.currency === 'USD' ? 'bank.usd' : 'bank.bob'] as string });
  }
  const missing = wanted.filter((entry) => !existing.has(entry.role) && accounts.has(entry.code));
  if (missing.length > 0) {
    await db.accountMapping.createMany({ data: missing.map((entry) => ({ companyId, role: entry.role, accountId: accounts.get(entry.code) as string })), skipDuplicates: true });
    result.mappings = missing.length;
  }

  // 5. the DS 24051 asset categories, only for a company that has none (HU-CON-29); a category whose account is not in the chart is left out
  if ((await db.assetCategory.count({ where: { companyId } })) === 0) {
    const data = DS24051_CATEGORIES.flatMap((category) => {
      const assetAccountId = accounts.get(category.assetAccountCode);
      const accumulatedAccountId = category.accumulatedAccountCode ? accounts.get(category.accumulatedAccountCode) : null;
      if (!assetAccountId || (category.depreciable && !accumulatedAccountId)) return [];
      return [{ companyId, code: category.code, name: category.name, usefulLifeYears: category.usefulLifeYears, ratePercent: category.ratePercent, depreciable: category.depreciable, assetAccountId, accumulatedAccountId: accumulatedAccountId ?? null }];
    });
    if (data.length > 0) await db.assetCategory.createMany({ data, skipDuplicates: true });
    result.assetCategories = data.length;
  }
  return result;
}
