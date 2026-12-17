import { Injectable, Logger } from '@nestjs/common';
import { Decimal, laPazToday, type AccountingSummary, type Permission, type SummaryKpi, type SummaryWidget, type SummaryWidgetKey } from '@rodasoft/domain';
import { ClsService } from 'nestjs-cls';
import type { AppClsStore } from '../../../common/cls';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { MembershipService } from '../../access/membership.service';
import { VatPeriodsService } from '../../invoicing/vat-periods.service';
import { PayablesService } from '../../purchasing/payables/payables.service';
import { AccountBalancesService } from '../books/account-balances';
import { ClosingsService } from '../closings/closings.service';
import { PendingPostingsService } from '../pending-postings/pending-postings.service';
import { ReceivablesService } from '../receivables/receivables.service';
import { StatementsService } from '../statements/statements.service';
import { TaxCalendarService } from '../taxes/tax-calendar.service';

const UPCOMING_TAXES = 5;
const CASH_ROLES = ['cash.default'];
const CASH_ROLE_PREFIXES = ['cash.register:', 'bank:'];

/** A widget, the permission of the screen it comes from, and how it is built; `null` = its source does not exist yet, so it is left out. */
interface Provider {
  key: SummaryWidgetKey;
  label: string;
  permission: Permission;
  build: (ctx: { today: string; month: string }) => Promise<SummaryWidget | null>;
}

/**
 * HU-CON-35 · the "Resumen" tab of Contabilidad. It computes nothing of its own: every figure is the answer of the service that owns it (receivables,
 * payables, VAT periods, income statement, tax calendar, pending postings, closings, the ledger balances). Each widget is built on its own: one that
 * fails comes back as an error widget and the others still answer; one whose source does not exist is simply absent, never invented. Each widget also
 * needs the permission of its source screen, so the summary shows nothing the user could not open.
 */
@Injectable()
export class AccountingSummaryService {
  private readonly logger = new Logger(AccountingSummaryService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly cls: ClsService<AppClsStore>,
    private readonly membership: MembershipService,
    private readonly balances: AccountBalancesService,
    private readonly receivables: ReceivablesService,
    private readonly payables: PayablesService,
    private readonly vatPeriods: VatPeriodsService,
    private readonly statements: StatementsService,
    private readonly taxes: TaxCalendarService,
    private readonly pending: PendingPostingsService,
    private readonly closings: ClosingsService,
  ) {}

  async summary(): Promise<AccountingSummary> {
    const today = laPazToday(new Date());
    const month = today.slice(0, 7);
    const membershipId = this.cls.get('membershipId');
    const granted = membershipId ? await this.membership.permissions(membershipId) : new Set<string>();
    const providers = this.providers().filter((p) => granted.has(p.permission));
    const settled = await Promise.allSettled(providers.map((p) => p.build({ today, month })));
    const widgets: SummaryWidget[] = [];
    settled.forEach((result, index) => {
      const provider = providers[index];
      if (result.status === 'fulfilled') {
        if (result.value) widgets.push(result.value);
        return;
      }
      this.logger.error(`Summary widget ${provider.key} failed`, result.reason instanceof Error ? result.reason.stack : String(result.reason));
      widgets.push({ key: provider.key, kind: 'error', label: provider.label });
    });
    return { generatedAt: new Date().toISOString(), period: month, widgets };
  }

  private providers(): Provider[] {
    const kpi = (key: SummaryWidgetKey, label: string, value: Decimal, href: string, extra: Partial<SummaryKpi> = {}): SummaryKpi => ({ key, kind: 'kpi', label, value: value.toString(), href, ...extra });
    return [
      {
        key: 'cash-and-banks',
        label: 'Caja y bancos',
        permission: 'accounting.reports.view',
        build: async ({ today }) => {
          const mappings = await this.prisma.tenant.accountMapping.findMany({
            where: { accountId: { not: null }, OR: [{ role: { in: CASH_ROLES } }, ...CASH_ROLE_PREFIXES.map((prefix) => ({ role: { startsWith: prefix } }))] },
            select: { accountId: true },
          });
          const ids = [...new Set(mappings.map((m) => m.accountId as string))];
          if (ids.length === 0) return null;
          const sums = await this.balances.sums({ to: today });
          const total = ids.reduce((acc, id) => {
            const sum = sums.get(id);
            return sum ? acc.add(Decimal.of(sum.debit)).sub(Decimal.of(sum.credit)) : acc;
          }, Decimal.zero());
          return kpi('cash-and-banks', 'Caja y bancos', total, '/accounting/banks');
        },
      },
      {
        key: 'receivables-overdue',
        label: 'Cuentas por cobrar (vencido)',
        permission: 'accounting.receivables.view',
        build: async ({ today }) => {
          const { totals } = await this.receivables.aging({ asOf: today });
          const overdue = (['DAYS_1_30', 'DAYS_31_60', 'DAYS_61_90', 'OVER_90'] as const).reduce((acc, bucket) => acc.add(Decimal.of(totals[bucket])), Decimal.zero());
          return kpi('receivables-overdue', 'Cuentas por cobrar (vencido)', overdue, '/accounting/receivables', { severity: overdue.isZero() ? undefined : 'warning' });
        },
      },
      {
        key: 'payables',
        label: 'Cuentas por pagar',
        permission: 'purchasing.payables.view',
        build: async () => {
          const { aging } = await this.payables.list({ page: 1, pageSize: 1 });
          return kpi('payables', 'Cuentas por pagar', Decimal.of(aging.total), '/purchasing/payables');
        },
      },
      {
        key: 'vat-estimate',
        label: 'IVA estimado del mes',
        permission: 'invoicing.vat-books.view',
        build: async ({ month }) => {
          const row = (await this.vatPeriods.list()).items.find((item) => item.period === month);
          if (!row) return null;
          return kpi('vat-estimate', 'IVA estimado del mes', Decimal.of(row.fiscalDebit).sub(Decimal.of(row.vatCredit)), '/invoicing/vat-periods', { note: `Período ${month}` });
        },
      },
      {
        key: 'month-result',
        label: 'Resultado del mes',
        permission: 'accounting.reports.view',
        build: async ({ today, month }) => {
          try {
            const statement = await this.statements.incomeStatement({ from: `${month}-01`, to: today });
            return kpi('month-result', 'Resultado del mes', Decimal.of(statement.subtotals.netResult.current), '/accounting/statements', { note: `Período ${month}` });
          } catch (error) {
            // a day outside every fiscal year: there is no statement to show yet
            if ((error as { getResponse?: () => { code?: string } }).getResponse?.().code === 'STATEMENT_DATE_OUT_OF_BOOKS') return null;
            throw error;
          }
        },
      },
      {
        key: 'upcoming-taxes',
        label: 'Próximos vencimientos',
        permission: 'accounting.taxes.view',
        build: async () => {
          const items = await this.taxes.pending(UPCOMING_TAXES);
          return { key: 'upcoming-taxes', kind: 'taxes', label: 'Próximos vencimientos', href: '/accounting/taxes', items: items.map((i) => ({ id: `${i.form}:${i.period}`, form: i.form, period: i.period, dueDate: i.dueDate, status: i.state })) };
        },
      },
      {
        key: 'pending-postings',
        label: 'Eventos en espera',
        permission: 'accounting.entries.view',
        build: async () => {
          const { waiting } = await this.pending.list('WAITING');
          return { key: 'pending-postings', kind: 'count', label: 'Eventos en espera', count: waiting, href: '/accounting/pending', severity: waiting > 0 ? 'warning' : undefined };
        },
      },
      {
        key: 'drafts',
        label: 'Borradores por revisar',
        permission: 'accounting.entries.view',
        build: async () => {
          const count = await this.prisma.tenant.journalEntry.count({ where: { status: 'DRAFT' } });
          return { key: 'drafts', kind: 'count', label: 'Borradores por revisar', count, href: '/accounting/entries' };
        },
      },
      {
        key: 'month-close',
        label: 'Cierre del mes',
        permission: 'accounting.entries.view',
        build: async ({ month }) => {
          const row = (await this.closings.list()).items.find((item) => item.period === month);
          if (!row) return null;
          return { key: 'month-close', kind: 'close', label: 'Cierre del mes', period: month, status: row.status, href: '/accounting/closings' };
        },
      },
    ];
  }
}
