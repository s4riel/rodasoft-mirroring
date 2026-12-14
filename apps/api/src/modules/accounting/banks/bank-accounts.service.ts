import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  Decimal,
  isValidStatementTemplate,
  paymentAccountRole,
  type BankAccountRow,
  type BankAccountsResponse,
  type BankAccountWriteRequest,
  type BankBookLine,
  type BankLedgerResponse,
  type BankCurrency,
  type PosBankMethod,
  type StatementTemplate,
  formatEntryNumber,
} from '@rodasoft/domain';
import { ClsService } from 'nestjs-cls';
import { AuditService } from '../../../common/audit/audit.service';
import type { AppClsStore } from '../../../common/cls';
import { PrismaService, type TenantTransaction } from '../../../common/prisma/prisma.service';
import { isRealDay } from '../accounting-validation';
import { accountingErrors } from '../accounting.errors';
import { bookBalances } from './bank-balance';
import { dayOf, WRITE_OPTIONS } from './banks.shared';

type AccountRecord = Prisma.PaymentAccountGetPayload<{ select: typeof ACCOUNT_SELECT }>;
const ACCOUNT_SELECT = {
  id: true,
  name: true,
  bankName: true,
  accountNumber: true,
  currency: true,
  status: true,
  posMethods: true,
  statementTemplate: true,
  reconcileFrom: true,
  updatedAt: true,
} satisfies Prisma.PaymentAccountSelect;

/**
 * Bank accounts (HU-CON-16): a `PaymentAccount` with its ledger account (the mapping `bank:<id>`), the POS methods it settles and its book movements.
 * Writes serialise on the company's POS methods (each method belongs to at most one account) and refuse a stale `expectedUpdatedAt`.
 */
@Injectable()
export class BankAccountsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cls: ClsService<AppClsStore>,
    private readonly audit: AuditService,
  ) {}

  async list(includeInactive = false): Promise<BankAccountsResponse> {
    const companyId = this.requireCompany();
    const accounts = await this.prisma.tenant.paymentAccount.findMany({ where: includeInactive ? {} : { status: 'ACTIVE' }, orderBy: [{ status: 'asc' }, { name: 'asc' }], select: ACCOUNT_SELECT });
    const [rows, ledgerOptions] = await Promise.all([this.rows(companyId, accounts), this.ledgerOptions()]);
    return { items: rows, ledgerOptions };
  }

  async detail(id: string): Promise<BankAccountRow> {
    const companyId = this.requireCompany();
    const account = await this.prisma.tenant.paymentAccount.findFirst({ where: { id }, select: ACCOUNT_SELECT });
    if (!account) throw accountingErrors.bankAccountNotFound();
    return (await this.rows(companyId, [account]))[0] as BankAccountRow;
  }

  async create(input: BankAccountWriteRequest): Promise<BankAccountRow> {
    const companyId = this.requireCompany();
    const id = await this.prisma.tenant.$transaction(async (tx) => {
      await this.lockPosMethods(tx, companyId);
      await this.checkPosMethods(tx, input.posMethods, null);
      const created = await tx.paymentAccount.create({
        select: { id: true },
        data: { companyId, name: input.name, bankName: input.bankName, accountNumber: input.accountNumber, currency: input.currency, posMethods: [...new Set(input.posMethods)] },
      });
      const mapped = await this.mapLedger(tx, companyId, created.id, input.currency, input.ledgerAccountId ?? null, true);
      await this.audit.log({ action: 'accounting.bank-account.create', entity: 'PaymentAccount', entityId: created.id, after: { name: input.name, bankName: input.bankName, currency: input.currency, posMethods: input.posMethods, ledgerAccountId: mapped } }, tx as unknown as Prisma.TransactionClient);
      return created.id;
    }, WRITE_OPTIONS);
    return this.detail(id);
  }

  async update(id: string, input: BankAccountWriteRequest): Promise<BankAccountRow> {
    const companyId = this.requireCompany();
    if (!input.expectedUpdatedAt) throw accountingErrors.expectedVersionRequired();
    await this.prisma.tenant.$transaction(async (tx) => {
      await this.lockPosMethods(tx, companyId);
      await tx.$queryRaw`SELECT id FROM payment_accounts WHERE id = ${id}::uuid AND company_id = ${companyId}::uuid FOR UPDATE`;
      const current = await tx.paymentAccount.findFirst({ where: { id }, select: { ...ACCOUNT_SELECT } });
      if (!current) throw accountingErrors.bankAccountNotFound();
      if (current.updatedAt.getTime() !== new Date(input.expectedUpdatedAt as string).getTime()) throw accountingErrors.staleUpdate();
      if (current.currency !== input.currency && (await this.hasMovements(tx, id))) throw accountingErrors.bankAccountCurrencyLocked();
      const posMethods = current.status === 'ACTIVE' ? [...new Set(input.posMethods)] : [];
      await this.checkPosMethods(tx, posMethods, id);
      await tx.paymentAccount.update({ where: { id }, data: { name: input.name, bankName: input.bankName, accountNumber: input.accountNumber, currency: input.currency, posMethods } });
      if (input.ledgerAccountId !== undefined) await this.mapLedger(tx, companyId, id, input.currency, input.ledgerAccountId, false);
      await this.audit.log(
        {
          action: 'accounting.bank-account.update',
          entity: 'PaymentAccount',
          entityId: id,
          before: { name: current.name, bankName: current.bankName, accountNumber: current.accountNumber, currency: current.currency, posMethods: current.posMethods },
          after: { name: input.name, bankName: input.bankName, accountNumber: input.accountNumber, currency: input.currency, posMethods, ledgerAccountId: input.ledgerAccountId },
        },
        tx as unknown as Prisma.TransactionClient,
      );
    }, WRITE_OPTIONS);
    return this.detail(id);
  }

  /** A deactivated account no longer receives POS methods; one with an open reconciliation that has matches stays active until it is closed. */
  async setStatus(id: string, status: 'ACTIVE' | 'INACTIVE'): Promise<BankAccountRow> {
    const companyId = this.requireCompany();
    await this.prisma.tenant.$transaction(async (tx) => {
      await this.lockPosMethods(tx, companyId);
      await tx.$queryRaw`SELECT id FROM payment_accounts WHERE id = ${id}::uuid AND company_id = ${companyId}::uuid FOR UPDATE`;
      const current = await tx.paymentAccount.findFirst({ where: { id }, select: { status: true } });
      if (!current) throw accountingErrors.bankAccountNotFound();
      if (current.status === status) return;
      if (status === 'INACTIVE' && (await tx.bankReconciliation.count({ where: { bankAccountId: id, status: 'OPEN', matches: { some: {} } } })) > 0) throw accountingErrors.bankAccountInUse();
      await tx.paymentAccount.update({ where: { id }, data: status === 'INACTIVE' ? { status, posMethods: [] } : { status } });
      await this.audit.log({ action: `accounting.bank-account.${status === 'ACTIVE' ? 'activate' : 'deactivate'}`, entity: 'PaymentAccount', entityId: id, before: { status: current.status }, after: { status } }, tx as unknown as Prisma.TransactionClient);
    }, WRITE_OPTIONS);
    return this.detail(id);
  }

  async getTemplate(id: string): Promise<StatementTemplate | null> {
    const account = await this.prisma.tenant.paymentAccount.findFirst({ where: { id }, select: { statementTemplate: true } });
    if (!account) throw accountingErrors.bankAccountNotFound();
    return isValidStatementTemplate(account.statementTemplate) ? account.statementTemplate : null;
  }

  async setTemplate(id: string, template: unknown): Promise<StatementTemplate> {
    if (!isValidStatementTemplate(template)) throw accountingErrors.templateInvalid();
    await this.prisma.tenant.$transaction(async (tx) => {
      const current = await tx.paymentAccount.findFirst({ where: { id }, select: { id: true } });
      if (!current) throw accountingErrors.bankAccountNotFound();
      await tx.paymentAccount.update({ where: { id }, data: { statementTemplate: template as unknown as Prisma.InputJsonValue } });
      await this.audit.log({ action: 'accounting.bank-account.template', entity: 'PaymentAccount', entityId: id, after: { template } }, tx as unknown as Prisma.TransactionClient);
    });
    return template;
  }

  /** The book movements of the account: the tagged lines with a running balance in the currency of the account. */
  async ledger(id: string, from?: string, to?: string): Promise<BankLedgerResponse> {
    const companyId = this.requireCompany();
    if ((from && !isRealDay(from)) || (to && !isRealDay(to)) || (from && to && from > to)) throw accountingErrors.rangeInvalid();
    const account = await this.detail(id);
    const raw = await this.prisma.tenant.paymentAccount.findFirstOrThrow({ where: { id }, select: { reconcileFrom: true, reconcileOpeningBalance: true } });
    const since = raw.reconcileFrom ? dayOf(raw.reconcileFrom) : null;
    const lines = await this.prisma.tenant.journalLine.findMany({
      where: {
        bankAccountId: id,
        entry: { status: { in: ['POSTED', 'REVERSED'] }, ...(since ? { date: { gte: new Date(`${since}T00:00:00Z`) } } : {}) },
      },
      orderBy: [{ entry: { date: 'asc' } }, { entry: { createdAt: 'asc' } }, { lineNo: 'asc' }],
      select: {
        id: true,
        debit: true,
        credit: true,
        foreignAmount: true,
        gloss: true,
        entry: { select: { id: true, type: true, number: true, date: true, gloss: true, fiscalYear: { select: { year: true } } } },
        bankMatches: { select: { id: true, reconciliation: { select: { status: true } } } },
      },
    });
    const usd = account.currency === 'USD';
    const signed = (line: (typeof lines)[number]): { debit: Decimal; credit: Decimal } => {
      const amount = usd ? Decimal.of(line.foreignAmount?.toFixed(2) ?? '0') : Decimal.of((line.debit.isZero() ? line.credit : line.debit).toFixed(2));
      return line.debit.isZero() ? { debit: Decimal.zero(), credit: amount } : { debit: amount, credit: Decimal.zero() };
    };
    let running = Decimal.of(raw.reconcileOpeningBalance?.toFixed(2) ?? '0');
    const opening0 = running;
    let before = opening0;
    const rows: BankBookLine[] = [];
    for (const line of lines) {
      const day = dayOf(line.entry.date);
      const { debit, credit } = signed(line);
      running = running.add(debit).sub(credit);
      if (from && day < from) {
        before = running;
        continue;
      }
      if (to && day > to) continue;
      rows.push({
        lineId: line.id,
        date: day,
        entryId: line.entry.id,
        entryNumber: line.entry.number !== null && line.entry.fiscalYear ? formatEntryNumber(line.entry.type, line.entry.fiscalYear.year, line.entry.number) : '',
        gloss: line.gloss ?? line.entry.gloss,
        debit: debit.toString(),
        credit: credit.toString(),
        balance: running.toString(),
        matched: line.bankMatches.length > 0,
      });
    }
    const opening = from ? before : opening0;
    const closing = rows.length > 0 ? (rows[rows.length - 1] as BankBookLine).balance : opening.toString();
    return { account: { ...account }, from: from ?? null, to: to ?? null, openingBalance: opening.toString(), rows, closingBalance: closing, untaggedCount: await this.untaggedCount(companyId, id) };
  }

  // ── Internals ──

  private async rows(companyId: string, accounts: AccountRecord[]): Promise<BankAccountRow[]> {
    if (accounts.length === 0) return [];
    const ids = accounts.map((account) => account.id);
    const [balances, mappings, closed] = await Promise.all([
      bookBalances(this.prisma.tenant, companyId, ids),
      this.prisma.tenant.accountMapping.findMany({ where: { role: { in: ids.map(paymentAccountRole) } }, select: { role: true, account: { select: { id: true, code: true, name: true } } } }),
      this.prisma.tenant.bankReconciliation.groupBy({ by: ['bankAccountId'], where: { bankAccountId: { in: ids }, status: 'CLOSED' }, _max: { period: true } }),
    ]);
    const ledger = new Map(mappings.map((mapping) => [mapping.role, mapping.account]));
    const lastClosed = new Map(closed.map((row) => [row.bankAccountId, row._max.period]));
    return accounts.map(
      (account): BankAccountRow => ({
        id: account.id,
        name: account.name,
        bankName: account.bankName,
        accountNumber: account.accountNumber,
        currency: account.currency,
        status: account.status === 'ACTIVE' ? 'ACTIVE' : 'INACTIVE',
        ledgerAccount: ledger.get(paymentAccountRole(account.id)) ?? null,
        posMethods: account.posMethods as PosBankMethod[],
        bookBalance: (balances.get(account.id) ?? Decimal.zero()).toString(),
        lastReconciledPeriod: lastClosed.get(account.id) ?? null,
        hasTemplate: isValidStatementTemplate(account.statementTemplate),
        updatedAt: account.updatedAt.toISOString(),
      }),
    );
  }

  /** The ledger accounts a bank account can point to: active postable accounts of the Disponible group. */
  private async ledgerOptions() {
    return this.prisma.tenant.account.findMany({ where: { isPostable: true, status: 'ACTIVE', code: { startsWith: '1.1.1' } }, orderBy: { code: 'asc' }, select: { id: true, code: true, name: true } });
  }

  /** Lines of the ledger accounts mapped to banks that no bank account claims: they stay out of the reconciliation. */
  private async untaggedCount(companyId: string, accountId: string): Promise<number> {
    const [row] = await this.prisma.tenant.$queryRaw<{ n: bigint }[]>`
      SELECT COUNT(*) AS n FROM journal_lines jl JOIN journal_entries je ON je.id = jl.entry_id
      WHERE jl.company_id = ${companyId}::uuid AND jl.bank_account_id IS NULL AND je.status::text IN ('POSTED', 'REVERSED')
        AND jl.account_id IN (SELECT account_id FROM account_mappings WHERE company_id = ${companyId}::uuid AND account_id IS NOT NULL AND role = ${paymentAccountRole(accountId)})`;
    return Number(row?.n ?? 0);
  }

  private async hasMovements(tx: TenantTransaction, id: string): Promise<boolean> {
    const [lines, movements] = await Promise.all([tx.journalLine.count({ where: { bankAccountId: id } }), tx.bankMovement.count({ where: { OR: [{ bankAccountId: id }, { counterBankAccountId: id }] } })]);
    return lines + movements > 0;
  }

  private lockPosMethods(tx: TenantTransaction, companyId: string): Promise<unknown> {
    return tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('bank-pos-methods'), hashtext(${companyId}))`;
  }

  /** Each POS method settles into at most one active account. */
  private async checkPosMethods(tx: TenantTransaction, methods: readonly string[], selfId: string | null): Promise<void> {
    if (methods.length === 0) return;
    const taken = await tx.paymentAccount.findMany({ where: { status: 'ACTIVE', posMethods: { hasSome: [...methods] }, ...(selfId ? { id: { not: selfId } } : {}) }, select: { posMethods: true } });
    const clash = [...new Set(taken.flatMap((row) => row.posMethods.filter((method) => methods.includes(method))))];
    if (clash.length > 0) throw accountingErrors.posMethodTaken(clash);
  }

  /** Points `bank:<id>` to the chosen ledger account, or (on create) to the account of the generic role of its currency. Returns the account id used. */
  private async mapLedger(tx: TenantTransaction, companyId: string, id: string, currency: BankCurrency, ledgerAccountId: string | null, create: boolean): Promise<string | null> {
    let accountId = ledgerAccountId;
    if (!accountId && create) accountId = (await tx.accountMapping.findFirst({ where: { role: currency === 'USD' ? 'bank.usd' : 'bank.bob' }, select: { accountId: true } }))?.accountId ?? null;
    if (accountId) {
      await tx.$queryRaw`SELECT id FROM accounts WHERE id = ${accountId}::uuid FOR UPDATE`;
      const account = await tx.account.findFirst({ where: { id: accountId }, select: { isPostable: true, status: true } });
      if (!account) throw accountingErrors.accountNotFound();
      if (!account.isPostable || account.status !== 'ACTIVE') throw accountingErrors.mappingAccountNotPostable();
    }
    const role = paymentAccountRole(id);
    const current = await tx.accountMapping.findFirst({ where: { role }, select: { id: true } });
    if (current) await tx.accountMapping.update({ where: { id: current.id }, data: { accountId, updatedById: this.cls.get('userId') ?? null } });
    else if (accountId) await tx.accountMapping.create({ data: { companyId, role, accountId, updatedById: this.cls.get('userId') ?? null } });
    return accountId;
  }

  private requireCompany(): string {
    const id = this.cls.get('companyId');
    if (!id) throw accountingErrors.bankAccountNotFound();
    return id;
  }
}
