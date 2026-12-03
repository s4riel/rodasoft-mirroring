import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  Decimal,
  laPazToday,
  settingOrDefault,
  type EntryLineDraft,
  type OpeningEntryResponse,
  type OpeningImportRowError,
  type OpeningImportSummary,
  type OpeningLineInput,
  type PartyType,
  type SaveOpeningEntryInput,
} from '@rodasoft/domain';
import { ClsService } from 'nestjs-cls';
import { AuditService } from '../../../common/audit/audit.service';
import type { AppClsStore } from '../../../common/cls';
import { OutboxService } from '../../../common/outbox/outbox.service';
import { PrismaService, type TenantTransaction } from '../../../common/prisma/prisma.service';
import { readListFile, type ListUploadFile } from '../../inventory/list-file';
import { dayOf, isRealDay } from '../accounting-validation';
import { accountingErrors } from '../accounting.errors';
import { EntriesService } from '../entries/entries.service';
import { EntryPostingService } from '../entries/entry-posting.service';
import { asDate, assertValidLines, lineRows, normalizeLine, sumDebit } from '../entries/entries.shared';

const asTx = (tx: TenantTransaction) => tx as unknown as Prisma.TransactionClient;
const OPENING_GLOSS = 'Asiento de apertura';
const START_DATE_KEY = 'accounting.startDate';
const MAX_ROWS = 2000;

/**
 * The opening entry (HU-CON-13): the balances of every account at the go-live date, with the customer and supplier detail of receivables and payables.
 * There is one per company and it is the first voucher of its fiscal year; posting it sets `accounting.startDate`, from which the documents post themselves.
 */
@Injectable()
export class OpeningEntryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cls: ClsService<AppClsStore>,
    private readonly audit: AuditService,
    private readonly entries: EntriesService,
    private readonly posting: EntryPostingService,
    private readonly outbox: OutboxService,
  ) {}

  async get(): Promise<OpeningEntryResponse> {
    const row = await this.prisma.tenant.journalEntry.findFirst({ where: { type: 'OPENING', status: { not: 'VOID' } }, select: { id: true }, orderBy: { createdAt: 'desc' } });
    return { entry: row ? await this.entries.get(row.id) : null, startDate: await this.startDate() };
  }

  /** Creates or replaces the draft. Once the opening entry is posted it is final: it can only be reversed like any other voucher. */
  async save(input: SaveOpeningEntryInput): Promise<OpeningEntryResponse> {
    if (!isRealDay(input.date)) throw accountingErrors.entryDateInvalid();
    const lines = input.lines.map((line) => normalizeLine({ ...line, currency: 'BOB' }));
    await this.writeDraft(input.date, lines);
    return this.get();
  }

  /**
   * Reads the balances from an Excel or CSV file: `account code · debit · credit · customer or supplier NIT / code`. A dry run only reports; without it, a file with
   * no error becomes the draft of the entry.
   */
  async importFile(file: ListUploadFile | undefined, options: { dryRun: boolean; date?: string }): Promise<OpeningImportSummary> {
    if (!file) throw accountingErrors.fileRequired();
    const text = await readListFile(file, 4);
    const rows = text
      .split('\n')
      .map((line) => line.split('\t').map((cell) => cell.trim()))
      .filter((cells) => cells.some((cell) => cell !== ''))
      // the template's header row is not data
      .filter((cells, index) => !(index === 0 && /c[oó]digo|cuenta/i.test(cells[0] ?? '')));
    if (rows.length === 0) throw accountingErrors.importEmpty();
    if (rows.length > MAX_ROWS) throw accountingErrors.importTooManyRows(MAX_ROWS);

    const codes = [...new Set(rows.map((cells) => cells[0] ?? ''))];
    const accounts = await this.prisma.tenant.account.findMany({ where: { code: { in: codes } }, select: { id: true, code: true, name: true, isPostable: true, status: true, requiresParty: true } });
    const byCode = new Map(accounts.map((account) => [account.code, account]));
    const roles = await this.prisma.tenant.accountMapping.findMany({ where: { role: { in: ['ar.customers', 'ap.suppliers'] } }, select: { role: true, accountId: true } });
    const partyTypeOf = new Map<string, PartyType>(roles.filter((row) => row.accountId).map((row) => [row.accountId as string, row.role === 'ar.customers' ? 'CUSTOMER' : 'SUPPLIER']));

    const keys = [...new Set(rows.map((cells) => cells[3] ?? '').filter((key) => key !== ''))];
    const [customers, suppliers] = keys.length
      ? await Promise.all([
          this.prisma.tenant.customer.findMany({ where: { OR: [{ documentNumber: { in: keys } }, { code: { in: keys } }] }, select: { id: true, name: true, code: true, documentNumber: true } }),
          this.prisma.tenant.supplier.findMany({ where: { OR: [{ nit: { in: keys } }, { code: { in: keys } }] }, select: { id: true, name: true, code: true, nit: true } }),
        ])
      : [[], []];

    const errors: OpeningImportRowError[] = [];
    const lines: OpeningImportSummary['lines'] = [];
    rows.forEach((cells, index) => {
      const row = index + 1;
      const fail = (code: OpeningImportRowError['code'], value: string | null): void => {
        errors.push({ row, code, value });
      };
      const account = byCode.get(cells[0] ?? '');
      if (!account) {
        fail('ACCOUNT_NOT_FOUND', cells[0] ?? null);
        return;
      }
      if (!account.isPostable) {
        fail('ACCOUNT_NOT_POSTABLE', account.code);
        return;
      }
      if (account.status !== 'ACTIVE') {
        fail('ACCOUNT_INACTIVE', account.code);
        return;
      }
      const debit = amount(cells[1]);
      const credit = amount(cells[2]);
      if (debit === null || credit === null || debit.isZero() === credit.isZero()) {
        fail('LINE_AMOUNT_INVALID', `${cells[1] ?? ''} / ${cells[2] ?? ''}`);
        return;
      }
      const key = cells[3] ?? '';
      let party: { type: PartyType; id: string; name: string } | null = null;
      if (key) {
        const wanted = partyTypeOf.get(account.id);
        const customer = customers.find((row2) => row2.documentNumber === key || row2.code === key);
        const supplier = suppliers.find((row2) => row2.nit === key || row2.code === key);
        if (wanted !== 'SUPPLIER' && customer) party = { type: 'CUSTOMER', id: customer.id, name: customer.name };
        else if (wanted !== 'CUSTOMER' && supplier) party = { type: 'SUPPLIER', id: supplier.id, name: supplier.name };
        if (!party) {
          fail('PARTY_NOT_FOUND', key);
          return;
        }
      } else if (account.requiresParty) {
        fail('PARTY_REQUIRED', account.code);
        return;
      }
      lines.push({ accountId: account.id, accountCode: account.code, accountName: account.name, debit: debit.toString(), credit: credit.toString(), partyType: party?.type ?? null, partyId: party?.id ?? null, partyName: party?.name ?? null });
    });

    let entry: OpeningImportSummary['entry'] = null;
    if (!options.dryRun && errors.length === 0) {
      const date = options.date ?? (await this.currentDraftDate()) ?? laPazToday(new Date());
      if (!isRealDay(date)) throw accountingErrors.entryDateInvalid();
      await this.writeDraft(date, lines.map((line) => normalizeLine({ accountId: line.accountId, debit: line.debit, credit: line.credit, partyType: line.partyType, partyId: line.partyId })));
      entry = (await this.get()).entry;
    }
    return { dryRun: options.dryRun, total: rows.length, valid: lines.length, errors, lines, entry };
  }

  /** Posts the draft as `A-YYYY-0001`: it must balance and be the first voucher of its fiscal year; it fixes the day the books start. */
  async post(): Promise<OpeningEntryResponse> {
    const companyId = this.cls.get('companyId') ?? '';
    const draft = await this.prisma.tenant.journalEntry.findFirst({ where: { type: 'OPENING', status: 'DRAFT' }, select: { id: true } });
    if (!draft) {
      if ((await this.prisma.tenant.journalEntry.count({ where: { type: 'OPENING', status: { in: ['POSTED', 'REVERSED'] } } })) > 0) throw accountingErrors.openingEntryExists();
      throw accountingErrors.openingEntryMissing();
    }
    await this.prisma.tenant.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`acct-opening:${companyId}`}))`;
      if ((await tx.journalEntry.count({ where: { type: 'OPENING', status: { in: ['POSTED', 'REVERSED'] } } })) > 0) throw accountingErrors.openingEntryExists();
      await this.posting.postInTx(
        tx,
        companyId,
        draft.id,
        {
          before: async (inner, entry, period) => {
            const others = await inner.journalEntry.count({ where: { fiscalYearId: period.fiscalYearId, status: { in: ['POSTED', 'REVERSED'] }, id: { not: entry.id } } });
            if (others > 0) throw accountingErrors.openingEntryNotFirst();
          },
          after: async (inner, entry) => {
            await this.setStartDate(inner, companyId, dayOf(entry.date));
            await this.retryParked(inner);
            await this.audit.log({ action: 'accounting.opening.post', entity: 'JournalEntry', entityId: entry.id, after: { startDate: dayOf(entry.date) } }, asTx(inner));
          },
        },
        'accounting.entry.post',
      );
    });
    return this.get();
  }

  // ── helpers ──

  private async writeDraft(date: string, lines: EntryLineDraft[]): Promise<void> {
    const companyId = this.cls.get('companyId') ?? '';
    await this.prisma.tenant.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`acct-opening:${companyId}`}))`;
      if ((await tx.journalEntry.count({ where: { type: 'OPENING', status: { in: ['POSTED', 'REVERSED'] } } })) > 0) throw accountingErrors.openingEntryExists();
      await assertValidLines(tx, lines);
      const period = date.slice(0, 7);
      const fiscalYearId = (await tx.accountingPeriod.findFirst({ where: { period }, select: { fiscalYearId: true } }))?.fiscalYearId ?? null;
      const existing = await tx.journalEntry.findFirst({ where: { type: 'OPENING', status: 'DRAFT' }, select: { id: true } });
      const base = { date: asDate(date), period, fiscalYearId, total: sumDebit(lines) };
      let id: string;
      if (existing) {
        id = existing.id;
        await tx.journalLine.deleteMany({ where: { entryId: id } });
        await tx.journalEntry.update({ where: { id }, data: base });
      } else {
        id = (await tx.journalEntry.create({ select: { id: true }, data: { companyId, type: 'OPENING', gloss: OPENING_GLOSS, origin: 'MANUAL', createdById: this.cls.get('userId') ?? null, ...base } })).id;
      }
      await tx.journalLine.createMany({ data: lineRows(companyId, id, lines) });
      await this.audit.log({ action: 'accounting.opening.save', entity: 'JournalEntry', entityId: id, after: { date, lines: lines.length } }, asTx(tx));
    });
  }

  private async currentDraftDate(): Promise<string | null> {
    const draft = await this.prisma.tenant.journalEntry.findFirst({ where: { type: 'OPENING', status: 'DRAFT' }, select: { date: true } });
    return draft ? dayOf(draft.date) : null;
  }

  /** The documents that arrived before the books started wait as `OPENING_NOT_POSTED`: now that they started, the worker books them (the ones before the start date close themselves). */
  private async retryParked(tx: TenantTransaction): Promise<void> {
    const waiting = await tx.pendingPosting.findMany({ where: { status: 'WAITING', reasonCode: 'OPENING_NOT_POSTED' }, select: { id: true, attempts: true } });
    for (const item of waiting) {
      await this.outbox.publish('entry.generate', { pendingPostingId: item.id }, { tx, idempotencyKey: `entry-generate:${item.id}:${item.attempts}` });
    }
  }

  private async startDate(): Promise<string | null> {
    const row = await this.prisma.tenant.companySetting.findFirst({ where: { key: START_DATE_KEY }, select: { value: true } });
    return settingOrDefault('accounting.startDate', row?.value);
  }

  private async setStartDate(tx: TenantTransaction, companyId: string, day: string): Promise<void> {
    const existing = await tx.companySetting.findFirst({ where: { key: START_DATE_KEY }, select: { id: true } });
    if (existing) await tx.companySetting.update({ where: { id: existing.id }, data: { value: day } });
    else await tx.companySetting.create({ data: { companyId, key: START_DATE_KEY, value: day } });
  }
}

/** `1.234,50` or `1234.50` as an amount; empty means zero; anything else is not an amount. */
function amount(text: string | undefined): Decimal | null {
  const value = (text ?? '').trim();
  if (value === '') return Decimal.zero();
  const plain = /,\d{1,2}$/.test(value) ? value.replace(/\./g, '').replace(',', '.') : value.replace(/,/g, '');
  if (!/^\d+(\.\d{1,2})?$/.test(plain)) return null;
  return Decimal.of(plain);
}

export type { OpeningLineInput };
