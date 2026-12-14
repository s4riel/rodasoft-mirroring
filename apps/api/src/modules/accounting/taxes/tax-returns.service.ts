import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  Decimal,
  TAX_REOPEN_REASON_MAX,
  TAX_REOPEN_REASON_MIN,
  TAX_ORDER_NUMBER_MAX,
  f200Figures,
  f400Figures,
  formatEntryNumber,
  iueFigures,
  isTaxForm,
  isTaxPeriodOf,
  laPazToday,
  lastDayOfPeriod,
  previousVatPeriod,
  taxReturnMachine,
  validateIueAdjustments,
  vatPeriodMachine,
  type IueAdjustment,
  type IueProvisionFact,
  type TaxEntryRef,
  type TaxForm,
  type TaxReturnBlocker,
  type TaxReturnContext,
  type TaxReturnDetail,
  type TaxReturnFileRequest,
  type TaxReturnPayRequest,
  type TaxReturnReopenRequest,
  type TaxReturnStatus,
  type TaxReturnUpdateRequest,
  type TaxReturnWarning,
} from '@rodasoft/domain';
import { ClsService } from 'nestjs-cls';
import { AccountingPeriodGuard } from '../../../common/accounting/accounting-period.guard';
import { AuditService } from '../../../common/audit/audit.service';
import type { AppClsStore } from '../../../common/cls';
import { OutboxService } from '../../../common/outbox/outbox.service';
import { PrismaService, type TenantTransaction } from '../../../common/prisma/prisma.service';
import { SettingsService } from '../../../common/settings/settings.service';
import { asClient } from '../../purchasing/purchasing-transaction';
import { isRealDay } from '../accounting-validation';
import { accountingErrors } from '../accounting.errors';
import { StatementsService } from '../statements/statements.service';
import { TaxCalendarService } from './tax-calendar.service';
import { WRITE_OPTIONS, accountBalanceAt, accruedCredit, dayOf, lockTaxReturns } from './taxes.shared';

type Db = Pick<TenantTransaction, 'taxReturn' | 'vatPeriod' | 'fiscalYear' | 'accountingPeriod' | 'accountMapping' | 'journalLine' | 'withholding' | 'companySetting' | 'journalEntry'>;
type Row = Prisma.TaxReturnGetPayload<{ include: { paymentAccount: { select: { id: true; name: true } } } }>;

/** The figures of a return that is not final yet, and what keeps it from being filed. */
interface Computed {
  figures: Record<string, string>;
  amountToPay: string;
  carryForward: string;
  blockers: TaxReturnBlocker[];
  warnings: { code: TaxReturnWarning; amount?: string }[];
  /** True when filing posts a settlement entry. */
  hasFilingEntry: boolean;
}

const ONE_BS = Decimal.of('1.00');
const SOURCE_TYPE = 'TAX_RETURN';

/**
 * The tax returns (HU-CON-25, 26): figures of the F-200 (IVA), F-400 (IT), F-500 (IUE), the withholdings forms F-570 and F-410 and the typed F-608.
 * A return is a draft whose figures are computed on each read, then it is filed (the numbers freeze, the settlement entry goes to the outbox) and paid
 * (the payment entry), or reopened with a reason while it is not paid. Everything that writes takes the company lock of the returns first, so the
 * carry-forward chain of the F-200 and two people filing the same return never race.
 */
@Injectable()
export class TaxReturnsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cls: ClsService<AppClsStore>,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
    private readonly guard: AccountingPeriodGuard,
    private readonly settings: SettingsService,
    private readonly statements: StatementsService,
    private readonly calendar: TaxCalendarService,
  ) {}

  async context(): Promise<TaxReturnContext> {
    const accounts = await this.prisma.tenant.paymentAccount.findMany({ where: { status: 'ACTIVE', currency: 'BOB' }, orderBy: { name: 'asc' }, select: { id: true, name: true, bankName: true, currency: true } });
    return { paymentAccounts: accounts.map((account) => ({ id: account.id, name: account.name, bankName: account.bankName, currency: account.currency })) };
  }

  async detail(form: string, period: string): Promise<TaxReturnDetail> {
    this.check(form, period);
    return this.read(this.prisma.tenant as unknown as Db, form as TaxForm, period);
  }

  /**
   * Where the IUE of a fiscal year stands for the year-end close (HU-CON-23): `DONE` when its provision entry is posted, `NOT_APPLICABLE` when the year has no
   * taxable profit (nothing to provision), `PENDING` otherwise (not provisioned yet, or the entry is still waiting for the worker). The year-end close passes its
   * transaction (after `lockTaxReturns`), so the answer cannot change before the close commits.
   */
  async iueProvisionState(year: number, tx?: TenantTransaction): Promise<IueProvisionFact> {
    const period = String(year);
    const db = (tx ?? this.prisma.tenant) as unknown as Db;
    const row = await db.taxReturn.findFirst({ where: { form: 'F500', period }, include: ROW_INCLUDE });
    if (row?.provisionAmount) {
      const posted = await db.journalEntry.count({ where: { sourceType: SOURCE_TYPE, sourceId: row.id, sourceEvent: 'iue.provisioned', status: 'POSTED' } });
      return posted > 0 ? 'DONE' : 'PENDING';
    }
    const computed = await this.compute(db, 'F500', period, row);
    return Decimal.of(computed.figures['iue'] ?? '0.00').isZero() ? 'NOT_APPLICABLE' : 'PENDING';
  }

  /** Saves what a person types before filing: the F-500 adjustments or the F-608 amount. */
  async update(form: string, period: string, input: TaxReturnUpdateRequest): Promise<TaxReturnDetail> {
    this.check(form, period);
    const taxForm = form as TaxForm;
    const companyId = this.requireCompany();
    if ((input.adjustments !== undefined && taxForm !== 'F500') || (input.manualAmount !== undefined && taxForm !== 'F608')) throw accountingErrors.taxAdjustmentsNotAllowed();
    const adjustments = input.adjustments?.map((item) => ({ description: item.description.trim(), amount: Decimal.of(item.amount).toString() }));
    if (adjustments) {
      const errors = validateIueAdjustments(adjustments);
      if (errors.length > 0) throw accountingErrors.taxAdjustmentsInvalid(errors);
    }
    await this.prisma.tenant.$transaction(async (tx) => {
      await lockTaxReturns(tx, companyId);
      const row = await tx.taxReturn.findFirst({ where: { form: taxForm, period } });
      if (row && row.status !== 'DRAFT') throw row.status === 'PAID' ? accountingErrors.taxReturnPaid() : accountingErrors.taxReturnNotDraft();
      if (row?.provisionAmount) throw accountingErrors.taxReturnNotDraft();
      const data = { ...(adjustments ? { adjustments } : {}), ...(input.manualAmount !== undefined ? { manualAmount: Decimal.of(input.manualAmount).toString() } : {}) };
      const saved = row
        ? await tx.taxReturn.update({ where: { id: row.id }, data })
        : await tx.taxReturn.create({ data: { companyId, form: taxForm, period, ...data } });
      await this.audit.log({ action: 'accounting.tax-return.update', entity: 'TaxReturn', entityId: saved.id, after: { form: taxForm, period, adjustments: adjustments?.length, manualAmount: input.manualAmount } }, asClient(tx));
    }, WRITE_OPTIONS);
    return this.detail(form, period);
  }

  /** Files the return: the figures freeze, its order number is recorded and, when it settles something, the entry goes to the worker. */
  async file(form: string, period: string, input: TaxReturnFileRequest): Promise<TaxReturnDetail> {
    this.check(form, period);
    const taxForm = form as TaxForm;
    const companyId = this.requireCompany();
    const userId = this.requireUser();
    const orderNumber = input.orderNumber.trim();
    if (orderNumber === '' || orderNumber.length > TAX_ORDER_NUMBER_MAX) throw accountingErrors.taxOrderNumberRequired();
    const filedOn = input.date ?? laPazToday(new Date());
    if (!isRealDay(filedOn)) throw accountingErrors.taxDateInvalid();
    await this.prisma.tenant.$transaction(async (tx) => {
      await lockTaxReturns(tx, companyId);
      const row = await tx.taxReturn.findFirst({ where: { form: taxForm, period }, include: ROW_INCLUDE });
      if (row && row.status !== 'DRAFT') throw accountingErrors.taxReturnAlreadyFiled();
      this.checkVersion(row, input.expectedUpdatedAt);
      const computed = await this.compute(tx, taxForm, period, row);
      this.throwBlocker(computed.blockers, period);
      // the settlement is dated the last day of the month it settles
      if (computed.hasFilingEntry) await this.guard.assertOpen(tx, companyId, period);
      const cycle = (row?.filingCycle ?? 0) + 1;
      const filing = {
        status: taxReturnMachine.next(row?.status ?? 'DRAFT', 'file'),
        figures: computed.figures,
        amountToPay: computed.amountToPay,
        carryForward: computed.carryForward,
        orderNumber,
        filedOn: new Date(`${filedOn}T00:00:00Z`),
        filedAt: new Date(),
        filedById: userId,
        filingCycle: cycle,
        reopenReason: null,
      };
      const saved = row ? await tx.taxReturn.update({ where: { id: row.id }, data: filing }) : await tx.taxReturn.create({ data: { companyId, form: taxForm, period, ...filing } });
      if (taxForm === 'F200') await this.fileVatPeriod(tx, companyId, period, userId);
      if (computed.hasFilingEntry) {
        await this.outbox.publish('tax-return.filed', { returnId: saved.id, form: taxForm, period, cycle }, { tx: asClient(tx), companyId, idempotencyKey: `tax-return.filed:${saved.id}:${cycle}` });
      }
      await this.audit.log({ action: 'accounting.tax-return.file', entity: 'TaxReturn', entityId: saved.id, before: { status: row?.status ?? 'DRAFT' }, after: { form: taxForm, period, orderNumber, amountToPay: computed.amountToPay, carryForward: computed.carryForward, cycle } }, asClient(tx));
    }, WRITE_OPTIONS);
    return this.detail(form, period);
  }

  /** Records the payment: the amount of the return goes out of a bank account. */
  async pay(form: string, period: string, input: TaxReturnPayRequest): Promise<TaxReturnDetail> {
    this.check(form, period);
    const taxForm = form as TaxForm;
    const companyId = this.requireCompany();
    const userId = this.requireUser();
    if (!isRealDay(input.date)) throw accountingErrors.taxDateInvalid();
    await this.prisma.tenant.$transaction(async (tx) => {
      await lockTaxReturns(tx, companyId);
      const row = await tx.taxReturn.findFirst({ where: { form: taxForm, period } });
      if (!row) throw accountingErrors.taxReturnNotFiled();
      this.checkVersion(row, input.expectedUpdatedAt);
      if (row.status === 'PAID') throw accountingErrors.taxReturnPaid();
      if (!taxReturnMachine.can(row.status, 'pay')) throw accountingErrors.taxReturnNotFiled();
      if (row.amountToPay.isZero()) throw accountingErrors.taxNothingToPay();
      if (!Decimal.of(input.amount).eq(Decimal.of(row.amountToPay.toFixed(2)))) throw accountingErrors.taxPaymentAmountMismatch(row.amountToPay.toFixed(2));
      let accountId: string | null = null;
      if (taxForm !== 'F608') {
        if (!input.paymentAccountId) throw accountingErrors.taxPaymentAccountRequired();
        const account = await tx.paymentAccount.findFirst({ where: { id: input.paymentAccountId }, select: { id: true, status: true, currency: true } });
        if (!account) throw accountingErrors.bankAccountNotFound();
        if (account.status !== 'ACTIVE') throw accountingErrors.bankAccountInactive();
        accountId = account.id;
        await this.guard.assertOpen(tx, companyId, input.date.slice(0, 7));
      }
      await tx.taxReturn.update({
        where: { id: row.id },
        data: { status: taxReturnMachine.next(row.status, 'pay'), paidOn: new Date(`${input.date}T00:00:00Z`), paidAt: new Date(), paidAmount: input.amount, paymentAccountId: accountId, paidById: userId },
      });
      if (taxForm !== 'F608') {
        await this.outbox.publish('tax-return.paid', { returnId: row.id, form: taxForm, period }, { tx: asClient(tx), companyId, idempotencyKey: `tax-return.paid:${row.id}` });
      }
      await this.audit.log({ action: 'accounting.tax-return.pay', entity: 'TaxReturn', entityId: row.id, before: { status: row.status }, after: { form: taxForm, period, amount: input.amount, date: input.date, paymentAccountId: accountId } }, asClient(tx));
    }, WRITE_OPTIONS);
    return this.detail(form, period);
  }

  /** Takes a filed return back to a draft with a reason: the worker posts the mirror of its settlement entry. A paid one is final. */
  async reopen(form: string, period: string, input: TaxReturnReopenRequest): Promise<TaxReturnDetail> {
    this.check(form, period);
    const taxForm = form as TaxForm;
    const companyId = this.requireCompany();
    const userId = this.requireUser();
    const reason = input.reason.trim();
    if (reason.length < TAX_REOPEN_REASON_MIN || reason.length > TAX_REOPEN_REASON_MAX) throw accountingErrors.taxReasonRequired();
    await this.prisma.tenant.$transaction(async (tx) => {
      await lockTaxReturns(tx, companyId);
      const row = await tx.taxReturn.findFirst({ where: { form: taxForm, period } });
      if (!row) throw accountingErrors.taxReturnNotFiled();
      this.checkVersion(row, input.expectedUpdatedAt);
      if (row.status === 'PAID') throw accountingErrors.taxReturnPaid();
      if (!taxReturnMachine.can(row.status, 'reopen')) throw accountingErrors.taxReturnNotFiled();
      if (taxForm === 'F200') {
        const later = await tx.taxReturn.findFirst({ where: { form: 'F200', period: { gt: period }, status: { not: 'DRAFT' } }, orderBy: { period: 'asc' }, select: { period: true } });
        if (later) throw accountingErrors.taxLaterReturnFiled(later.period);
      }
      const figures = (row.figures ?? {}) as Record<string, string>;
      const hadEntry = this.filingPosts(taxForm, figures);
      if (hadEntry) {
        // the mirror is dated today: the month must accept it, and the original must be in the books (otherwise there is nothing to mirror)
        await this.guard.assertOpen(tx, companyId, laPazToday(new Date()).slice(0, 7));
        const entry = await tx.journalEntry.findFirst({ where: { sourceType: SOURCE_TYPE, sourceId: row.id, sourceEvent: `tax-return.filed:${row.filingCycle}`, status: { in: ['POSTED', 'REVERSED'] } }, select: { id: true } });
        if (!entry) throw accountingErrors.taxEntryNotPosted();
      }
      await tx.taxReturn.update({
        where: { id: row.id },
        data: { status: taxReturnMachine.next(row.status, 'reopen'), figures: Prisma.DbNull, amountToPay: 0, carryForward: 0, orderNumber: null, filedOn: null, filedAt: null, filedById: null, reopenReason: reason, reopenedAt: new Date(), reopenedById: userId },
      });
      if (taxForm === 'F200') await this.unfileVatPeriod(tx, companyId, period);
      if (hadEntry) {
        await this.outbox.publish('tax-return.reopened', { returnId: row.id, form: taxForm, period, cycle: row.filingCycle, reason }, { tx: asClient(tx), companyId, idempotencyKey: `tax-return.reopened:${row.id}:${row.filingCycle}` });
      }
      await this.audit.log({ action: 'accounting.tax-return.reopen', entity: 'TaxReturn', entityId: row.id, before: { status: row.status, orderNumber: row.orderNumber }, after: { form: taxForm, period, reason } }, asClient(tx));
    }, WRITE_OPTIONS);
    return this.detail(form, period);
  }

  /** "Generar provisión": posts the IUE of the fiscal year, dated its last day, and freezes the adjustments. */
  async provision(yearText: string): Promise<TaxReturnDetail> {
    this.check('F500', yearText);
    const companyId = this.requireCompany();
    const userId = this.requireUser();
    await this.prisma.tenant.$transaction(async (tx) => {
      await lockTaxReturns(tx, companyId);
      const row = await tx.taxReturn.findFirst({ where: { form: 'F500', period: yearText }, include: ROW_INCLUDE });
      if (row && row.status !== 'DRAFT') throw accountingErrors.taxReturnNotDraft();
      if (row?.provisionAmount) throw accountingErrors.iueProvisionExists();
      const computed = await this.compute(tx, 'F500', yearText, row);
      const amount = Decimal.of(computed.figures['iue'] ?? '0.00');
      if (amount.isZero()) throw accountingErrors.taxNothingToPay();
      const fiscalYear = await tx.fiscalYear.findFirst({ where: { year: Number(yearText) }, select: { endDate: true } });
      if (!fiscalYear) throw accountingErrors.fiscalYearNotFound();
      // the provision is dated the last day of the year: that month must still be open
      await this.guard.assertOpen(tx, companyId, dayOf(fiscalYear.endDate).slice(0, 7));
      const data = { figures: computed.figures, provisionAmount: amount.toString(), provisionedAt: new Date(), provisionedById: userId, amountToPay: amount.toString() };
      const saved = row ? await tx.taxReturn.update({ where: { id: row.id }, data }) : await tx.taxReturn.create({ data: { companyId, form: 'F500', period: yearText, ...data } });
      await this.outbox.publish('iue.provisioned', { returnId: saved.id, period: yearText, amount: amount.toString() }, { tx: asClient(tx), companyId, idempotencyKey: `iue.provisioned:${saved.id}` });
      await this.audit.log({ action: 'accounting.tax-return.provision', entity: 'TaxReturn', entityId: saved.id, after: { period: yearText, amount: amount.toString(), figures: computed.figures } }, asClient(tx));
    }, WRITE_OPTIONS);
    return this.detail('F500', yearText);
  }

  // ── reading ──

  private async read(db: Db, form: TaxForm, period: string): Promise<TaxReturnDetail> {
    const row = await db.taxReturn.findFirst({ where: { form, period }, include: ROW_INCLUDE });
    const status: TaxReturnStatus = row?.status ?? 'DRAFT';
    const computed = status === 'DRAFT' ? await this.compute(db, form, period, row) : null;
    const figures = computed ? computed.figures : ((row?.figures ?? {}) as Record<string, string>);
    const blockers = computed?.blockers ?? [];
    const amountToPay = computed ? computed.amountToPay : (row?.amountToPay.toFixed(2) ?? '0.00');
    const provisioned = Boolean(row?.provisionAmount);
    const blocking = blockers.filter((blocker) => blocker !== 'NOTHING_TO_PAY');
    const entries = await this.entriesOf(db, row);
    return {
      id: row?.id ?? null,
      form,
      period,
      status,
      dueDate: await this.calendar.dueDate(form, period),
      figures,
      adjustments: ((row?.adjustments ?? []) as unknown as IueAdjustment[]).map((item) => ({ description: item.description, amount: item.amount })),
      amountToPay,
      carryForward: computed ? computed.carryForward : (row?.carryForward.toFixed(2) ?? '0.00'),
      orderNumber: row?.orderNumber ?? null,
      filedAt: row?.filedAt?.toISOString() ?? null,
      paidAt: row?.paidAt?.toISOString() ?? null,
      paidDate: row?.paidOn ? dayOf(row.paidOn) : null,
      paidAmount: row?.paidAmount?.toFixed(2) ?? null,
      paymentAccount: row?.paymentAccount ?? null,
      reopenReason: row?.reopenReason ?? null,
      provisionAmount: row?.provisionAmount?.toFixed(2) ?? null,
      entries,
      blockers,
      warnings: computed?.warnings ?? [],
      canEdit: status === 'DRAFT' && (form === 'F500' || form === 'F608') && !provisioned,
      canProvision: form === 'F500' && status === 'DRAFT' && !provisioned && !Decimal.of(figures['iue'] ?? '0.00').isZero(),
      canFile: status === 'DRAFT' && blocking.length === 0,
      canPay: status === 'FILED' && !Decimal.of(amountToPay).isZero(),
      canReopen: status === 'FILED',
      updatedAt: row?.updatedAt.toISOString() ?? null,
    };
  }

  private async entriesOf(db: Db, row: Row | null): Promise<TaxReturnDetail['entries']> {
    const none: TaxReturnDetail['entries'] = { filing: null, payment: null, provision: null };
    if (!row) return none;
    const found = await db.journalEntry.findMany({
      where: { sourceType: SOURCE_TYPE, sourceId: row.id, sourceEvent: { in: [`tax-return.filed:${row.filingCycle}`, 'tax-return.paid', 'iue.provisioned'] }, status: { in: ['POSTED', 'REVERSED'] } },
      select: { id: true, type: true, number: true, sourceEvent: true, fiscalYear: { select: { year: true } } },
    });
    const ref = (event: string): TaxEntryRef | null => {
      const entry = found.find((item) => item.sourceEvent === event);
      return entry && entry.number !== null && entry.fiscalYear ? { id: entry.id, number: formatEntryNumber(entry.type, entry.fiscalYear.year, entry.number) } : null;
    };
    return { filing: ref(`tax-return.filed:${row.filingCycle}`), payment: ref('tax-return.paid'), provision: ref('iue.provisioned') };
  }

  /** The figures of a return that is still a draft. */
  private async compute(db: Db, form: TaxForm, period: string, row: Row | null): Promise<Computed> {
    switch (form) {
      case 'F200':
        return this.computeF200(db, period);
      case 'F400':
        return this.computeF400(db, period);
      case 'F500':
        return this.computeF500(db, period, row);
      case 'F570':
      case 'F410':
        return this.computeWithholdings(db, form, period);
      case 'F608': {
        const amount = row?.manualAmount?.toFixed(2) ?? '0.00';
        return { figures: { amount }, amountToPay: amount, carryForward: '0.00', blockers: [], warnings: [], hasFilingEntry: false };
      }
    }
  }

  private async closedVatPeriod(db: Db, period: string): Promise<{ salesTotal: string; fiscalDebit: string; vatCredit: string } | null> {
    const vat = await db.vatPeriod.findFirst({ where: { period }, select: { status: true, salesTotal: true, fiscalDebit: true, vatCredit: true } });
    if (!vat || vat.status === 'OPEN' || vat.fiscalDebit === null || vat.vatCredit === null || vat.salesTotal === null) return null;
    return { salesTotal: vat.salesTotal.toFixed(2), fiscalDebit: vat.fiscalDebit.toFixed(2), vatCredit: vat.vatCredit.toFixed(2) };
  }

  private async computeF200(db: Db, period: string): Promise<Computed> {
    const blockers: TaxReturnBlocker[] = [];
    const vat = await this.closedVatPeriod(db, period);
    if (!vat) blockers.push('VAT_PERIOD_NOT_CLOSED');
    // the credit left by the previous month: its filed F-200 (the very first month starts from the setting)
    let carriedIn = '0.00';
    const previous = previousVatPeriod(period);
    const previousVat = await db.vatPeriod.findFirst({ where: { period: previous }, select: { id: true } });
    if (!previousVat) carriedIn = await this.settings.get('accounting.vatCarriedCreditStart', db);
    else {
      const last = await db.taxReturn.findFirst({ where: { form: 'F200', period: previous }, select: { status: true, carryForward: true } });
      if (last && last.status !== 'DRAFT') carriedIn = last.carryForward.toFixed(2);
      else blockers.push('PREVIOUS_RETURN_NOT_FILED');
    }
    const figures = f200Figures({ fiscalDebit: vat?.fiscalDebit ?? '0.00', vatCredit: vat?.vatCredit ?? '0.00', carriedIn });
    return { figures: { ...figures }, amountToPay: figures.toPay, carryForward: figures.carryForward, blockers, warnings: [], hasFilingEntry: !Decimal.of(figures.fiscalDebit).isZero() };
  }

  private async computeF400(db: Db, period: string): Promise<Computed> {
    const blockers: TaxReturnBlocker[] = [];
    const warnings: Computed['warnings'] = [];
    const vat = await this.closedVatPeriod(db, period);
    if (!vat) blockers.push('VAT_PERIOD_NOT_CLOSED');
    const available = await accountBalanceAt(db, 'iue.receivable', lastDayOfPeriod(period));
    const figures = f400Figures({ grossIncome: vat?.salesTotal ?? '0.00', itRatePercent: await this.settings.get('accounting.itRate', db), iueAvailable: available.toString() });
    const accrued = await accruedCredit(db, 'it.payable', period);
    const difference = accrued.sub(Decimal.of(figures.itDue));
    if (vat && (difference.isNegative() ? difference.neg() : difference).cmp(ONE_BS) > 0) warnings.push({ code: 'IT_BOOKS_DIFFERENCE', amount: difference.toString() });
    return {
      figures: { ...figures, accruedInBooks: accrued.toString(), booksDifference: difference.toString() },
      amountToPay: figures.toPay,
      carryForward: '0.00',
      blockers,
      warnings,
      hasFilingEntry: !Decimal.of(figures.iueCompensated).isZero(),
    };
  }

  private async computeF500(db: Db, period: string, row: Row | null): Promise<Computed> {
    const fiscalYear = await db.fiscalYear.findFirst({ where: { year: Number(period) }, select: { id: true, startDate: true, endDate: true } });
    if (!fiscalYear) throw accountingErrors.fiscalYearNotFound();
    const adjustments = ((row?.adjustments ?? []) as unknown as IueAdjustment[]).map((item) => ({ description: item.description, amount: item.amount }));
    const statement = await this.statements.incomeStatement({ from: dayOf(fiscalYear.startDate), to: dayOf(fiscalYear.endDate) });
    const figures = iueFigures(statement.subtotals.resultBeforeTax.current, adjustments, await this.settings.get('accounting.iueRate', db));
    const blockers: TaxReturnBlocker[] = [];
    const warnings: Computed['warnings'] = [];
    // an F-500 is filed over the provision that was posted: what the books say is what is declared
    const provisioned = row?.provisionAmount ? row.provisionAmount.toFixed(2) : null;
    if (provisioned === null) blockers.push('IUE_PROVISION_REQUIRED');
    const openMonths = await db.accountingPeriod.count({ where: { fiscalYearId: fiscalYear.id, status: 'OPEN' } });
    if (openMonths > 0) warnings.push({ code: 'FISCAL_YEAR_OPEN_MONTHS' });
    // the IUE credit of the year before expires when this F-500 is due: what is left of it by then is lost
    const due = await this.calendar.dueDate('F500', period);
    if (due && due < laPazToday(new Date())) {
      const left = await accountBalanceAt(db, 'iue.receivable', due, row ? { sourceType: SOURCE_TYPE, sourceId: row.id } : undefined);
      if (!left.isZero() && !left.isNegative()) warnings.push({ code: 'IUE_BALANCE_EXPIRED', amount: left.toString() });
    }
    // after the provision the figures are the ones it was posted with, whatever the books say now
    const shown = provisioned && row?.figures ? (row.figures as Record<string, string>) : { ...figures };
    return { figures: { ...shown, ...(provisioned ? { provision: provisioned } : {}) }, amountToPay: provisioned ?? figures.iue, carryForward: '0.00', blockers, warnings, hasFilingEntry: false };
  }

  private async computeWithholdings(db: Db, form: 'F570' | 'F410', period: string): Promise<Computed> {
    const sums = await db.withholding.aggregate({
      _sum: { base: true, iueAmount: true, itAmount: true },
      _count: true,
      where: { status: 'ACTIVE', payment: { status: 'PAID', date: { gte: new Date(`${period}-01T00:00:00Z`), lte: new Date(`${lastDayOfPeriod(period)}T00:00:00Z`) } } },
    });
    const total = (form === 'F570' ? sums._sum.iueAmount : sums._sum.itAmount)?.toFixed(2) ?? '0.00';
    return { figures: { total, base: sums._sum.base?.toFixed(2) ?? '0.00', vouchers: String(sums._count) }, amountToPay: total, carryForward: '0.00', blockers: [], warnings: [], hasFilingEntry: false };
  }

  // ── helpers ──

  /** Whether filing a return with these frozen figures posted an entry (the same rule `compute` uses). */
  private filingPosts(form: TaxForm, figures: Record<string, string>): boolean {
    if (form === 'F200') return !Decimal.of(figures['fiscalDebit'] ?? '0.00').isZero();
    if (form === 'F400') return !Decimal.of(figures['iueCompensated'] ?? '0.00').isZero();
    return false;
  }

  private throwBlocker(blockers: readonly TaxReturnBlocker[], period: string): void {
    if (blockers.includes('VAT_PERIOD_NOT_CLOSED')) throw accountingErrors.vatPeriodNotClosed(period);
    if (blockers.includes('PREVIOUS_RETURN_NOT_FILED')) throw accountingErrors.previousReturnNotFiled(previousVatPeriod(period));
    if (blockers.includes('IUE_PROVISION_REQUIRED')) throw accountingErrors.iueProvisionRequired();
  }

  /** Filing the F-200 files the VAT period too (the same transaction): the books of the month are final. */
  private async fileVatPeriod(tx: TenantTransaction, companyId: string, period: string, userId: string): Promise<void> {
    const vat = await tx.vatPeriod.findFirst({ where: { period }, select: { status: true } });
    if (!vat || !vatPeriodMachine.can(vat.status, 'file')) return;
    await tx.vatPeriod.update({ where: { companyId_period: { companyId, period } }, data: { status: vatPeriodMachine.next(vat.status, 'file'), filedAt: new Date(), filedById: userId } });
  }

  /** Reopening the F-200 gives the VAT period back its `CLOSED` state, so its books can still be reopened if the declaration has to change. */
  private async unfileVatPeriod(tx: TenantTransaction, companyId: string, period: string): Promise<void> {
    const vat = await tx.vatPeriod.findFirst({ where: { period }, select: { status: true } });
    if (!vat || !vatPeriodMachine.can(vat.status, 'unfile')) return;
    await tx.vatPeriod.update({ where: { companyId_period: { companyId, period } }, data: { status: vatPeriodMachine.next(vat.status, 'unfile'), filedAt: null, filedById: null } });
  }

  private checkVersion(row: { updatedAt: Date } | null, expected: string | undefined): void {
    if (expected && row && row.updatedAt.getTime() !== new Date(expected).getTime()) throw accountingErrors.taxReturnModified();
  }

  private check(form: string, period: string): void {
    if (!isTaxForm(form) || !isTaxPeriodOf(form, period)) throw accountingErrors.taxFormUnknown();
  }

  private requireCompany(): string {
    const id = this.cls.get('companyId');
    if (!id) throw accountingErrors.taxFormUnknown();
    return id;
  }

  private requireUser(): string {
    const id = this.cls.get('userId');
    if (!id) throw accountingErrors.taxFormUnknown();
    return id;
  }
}

const ROW_INCLUDE = { paymentAccount: { select: { id: true, name: true } } } as const;
