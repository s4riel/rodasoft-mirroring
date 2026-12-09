import { Prisma } from '@prisma/client';
import {
  Decimal,
  formatEntryNumber,
  validateDraftEntry,
  type AccountFacts,
  type EntryLineDraft,
  type EntryLineInput,
  type EntryType,
} from '@rodasoft/domain';
import type { TenantTransaction } from '../../../common/prisma/prisma.service';
import { accountingErrors } from '../accounting.errors';

export const asDate = (day: string): Date => new Date(`${day}T00:00:00.000Z`);

/** The part of a tenant client the shared helpers read (the client and its transactions both fit). */
type Reader = Pick<TenantTransaction, 'account' | 'customer' | 'supplier' | 'costCenter' | 'paymentAccount' | 'accountMapping'>;

/** What validation needs to know about the accounts a voucher touches. */
export async function loadAccountFacts(db: Pick<Reader, 'account'>, ids: readonly string[]): Promise<Map<string, AccountFacts>> {
  const rows = await db.account.findMany({
    where: { id: { in: [...new Set(ids)] } },
    select: { id: true, isPostable: true, status: true, requiresParty: true, requiresCostCenter: true, currency: true },
  });
  return new Map(
    rows.map((row) => [row.id, { isPostable: row.isPostable, active: row.status === 'ACTIVE', requiresParty: row.requiresParty, requiresCostCenter: row.requiresCostCenter, currency: row.currency }]),
  );
}

/** A line as the database stores it: a Bs line keeps no USD amount or rate. */
export function normalizeLine(line: EntryLineInput): EntryLineDraft {
  const usd = line.currency === 'USD' || !!line.foreignAmount;
  return {
    accountId: line.accountId,
    debit: Decimal.of(line.debit || '0').toString(),
    credit: Decimal.of(line.credit || '0').toString(),
    currency: usd ? 'USD' : 'BOB',
    foreignAmount: usd ? (line.foreignAmount ?? null) : null,
    exchangeRate: usd ? (line.exchangeRate ?? null) : null,
    partyType: line.partyId ? (line.partyType ?? null) : null,
    partyId: line.partyType ? (line.partyId ?? null) : null,
    costCenterId: line.costCenterId ?? null,
    bankAccountId: line.bankAccountId ?? null,
    gloss: line.gloss?.trim() || null,
  };
}

/**
 * The per-line rules of a voucher against the real accounts, plus the existence of the parties and cost centers it names. Throws the first
 * failing code (`ACCOUNT_NOT_POSTABLE`, `PARTY_REQUIRED`...) with every error in `details`.
 */
export async function assertValidLines(db: Reader, lines: readonly EntryLineDraft[]): Promise<void> {
  const facts = await loadAccountFacts(db, lines.map((line) => line.accountId));
  const errors = validateDraftEntry(lines, facts);
  const customers = [...new Set(lines.filter((line) => line.partyType === 'CUSTOMER' && line.partyId).map((line) => line.partyId as string))];
  const suppliers = [...new Set(lines.filter((line) => line.partyType === 'SUPPLIER' && line.partyId).map((line) => line.partyId as string))];
  const centers = [...new Set(lines.filter((line) => line.costCenterId).map((line) => line.costCenterId as string))];
  const banks = [...new Set(lines.filter((line) => line.bankAccountId).map((line) => line.bankAccountId as string))];
  const [foundCustomers, foundSuppliers, foundCenters, foundBanks, bankLedger] = await Promise.all([
    customers.length ? db.customer.findMany({ where: { id: { in: customers } }, select: { id: true } }) : [],
    suppliers.length ? db.supplier.findMany({ where: { id: { in: suppliers } }, select: { id: true } }) : [],
    centers.length ? db.costCenter.findMany({ where: { id: { in: centers } }, select: { id: true } }) : [],
    banks.length ? db.paymentAccount.findMany({ where: { id: { in: banks } }, select: { id: true, currency: true } }) : [],
    // a line can only be tagged when its account is one of the bank ledger accounts
    banks.length ? db.accountMapping.findMany({ where: { accountId: { not: null }, OR: [{ role: { in: banks.map((id) => `bank:${id}`) } }, { role: { in: ['bank.bob', 'bank.usd'] } }] }, select: { accountId: true, role: true } }) : [],
  ]);
  const knownParty = new Set([...foundCustomers, ...foundSuppliers].map((row) => row.id));
  const knownCenters = new Set(foundCenters.map((row) => row.id));
  const knownBanks = new Set(foundBanks.map((row) => row.id));
  const bankCurrency = new Map(foundBanks.map((row) => [row.id, row.currency]));
  // a tag is valid on the ledger account of THAT bank account (`bank:<id>`), or on the generic account of its currency when it has no mapping of its own
  const ledgerOf = (bankId: string): Set<string> => {
    const own = bankLedger.filter((row) => row.role === `bank:${bankId}`).map((row) => row.accountId as string);
    if (own.length > 0) return new Set(own);
    const generic = bankCurrency.get(bankId) === 'USD' ? 'bank.usd' : 'bank.bob';
    return new Set(bankLedger.filter((row) => row.role === generic).map((row) => row.accountId as string));
  };
  lines.forEach((line, index) => {
    if (line.partyId && !knownParty.has(line.partyId)) errors.push({ line: index + 1, code: 'PARTY_REQUIRED' });
    if (line.costCenterId && !knownCenters.has(line.costCenterId)) errors.push({ line: index + 1, code: 'COST_CENTER_REQUIRED' });
    if (line.bankAccountId && (!knownBanks.has(line.bankAccountId) || !ledgerOf(line.bankAccountId).has(line.accountId))) errors.push({ line: index + 1, code: 'BANK_ACCOUNT_INVALID' });
    // the balance of a USD account is the sum of the foreign amounts: a tagged line without one would count as zero
    else if (line.bankAccountId && bankCurrency.get(line.bankAccountId) === 'USD' && (!line.foreignAmount || line.currency !== 'USD')) errors.push({ line: index + 1, code: 'BANK_ACCOUNT_FOREIGN_REQUIRED' });
  });
  if (errors.length > 0) throw accountingErrors.entryLinesInvalid(errors);
}

export const sumDebit = (lines: readonly Pick<EntryLineDraft, 'debit'>[]): string => lines.reduce((acc, line) => acc.add(Decimal.of(line.debit)), Decimal.zero()).toString();

/** Rows of `journal_lines` for an entry, numbered from 1. */
export function lineRows(companyId: string, entryId: string, lines: readonly EntryLineDraft[]): Prisma.JournalLineCreateManyInput[] {
  return lines.map((line, index) => ({
    companyId,
    entryId,
    lineNo: index + 1,
    accountId: line.accountId,
    debit: line.debit,
    credit: line.credit,
    currency: line.currency ?? 'BOB',
    foreignAmount: line.foreignAmount ?? null,
    exchangeRate: line.exchangeRate ?? null,
    partyType: line.partyType ?? null,
    partyId: line.partyId ?? null,
    costCenterId: line.costCenterId ?? null,
    bankAccountId: line.bankAccountId ?? null,
    gloss: line.gloss ?? null,
  }));
}

export const displayNumber = (entry: { type: EntryType; number: number | null; fiscalYear: { year: number } | null }): string | null =>
  entry.number !== null && entry.fiscalYear ? formatEntryNumber(entry.type, entry.fiscalYear.year, entry.number) : null;

/** The entry row locked for update, with what the callers decide on. */
export interface LockedEntry {
  id: string;
  status: 'DRAFT' | 'POSTED' | 'REVERSED' | 'VOID';
  type: EntryType;
  origin: 'MANUAL' | 'AUTOMATIC';
  date: Date;
  gloss: string;
  updatedAt: Date;
  number: number | null;
  fiscalYearId: string | null;
}

export async function lockEntry(tx: TenantTransaction, companyId: string, id: string): Promise<LockedEntry> {
  const [row] = await tx.$queryRaw<
    { id: string; status: LockedEntry['status']; type: EntryType; origin: LockedEntry['origin']; date: Date; gloss: string; updated_at: Date; number: number | null; fiscal_year_id: string | null }[]
  >`SELECT id, status::text AS status, type::text AS type, origin::text AS origin, date, gloss, updated_at, number, fiscal_year_id
    FROM journal_entries WHERE id = ${id}::uuid AND company_id = ${companyId}::uuid FOR UPDATE`;
  if (!row) throw accountingErrors.entryNotFound();
  return { id: row.id, status: row.status, type: row.type, origin: row.origin, date: row.date, gloss: row.gloss, updatedAt: row.updated_at, number: row.number, fiscalYearId: row.fiscal_year_id };
}
