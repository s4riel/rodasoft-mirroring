import { ChangeDetectionStrategy, Component, computed, DestroyRef, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { TRIAL_BALANCE_MAX_LEVEL, type AccountingPeriodItem, type FiscalYearItem, type TrialBalanceQuery, type TrialBalanceResponse } from '@rodasoft/domain';
import {
  ButtonComponent,
  CanDirective,
  DocTableColumn,
  EmptyStateIllustratedComponent,
  FieldComponent,
  IconComponent,
  NoteComponent,
  PageHeaderComponent,
  SelectComponent,
  SelectOption,
  SkeletonComponent,
  StatusPillComponent,
  SwitchComponent,
  ToastService,
  TreeTableCellDirective,
  TreeTableComponent,
  TreeTableRow,
  treeParentIds,
} from '@rodasoft/ui';
import type { Subscription } from 'rxjs';
import { problemOf } from '../../../core/api-error';
import { saveBlob } from '../../../core/file-download';
import { AccountingApi } from '../accounting-api.service';
import { accountingMessage, today } from '../accounting-format';
import { monthName, signedMoney } from './book-format';

type LoadState = 'loading' | 'ready' | 'error' | 'forbidden';

const COLUMNS: DocTableColumn[] = [
  { key: 'code', label: 'Código', width: 'var(--size-card-md)' },
  { key: 'name', label: 'Cuenta', type: 'custom' },
  { key: 'debit', label: 'Sumas Debe', type: 'number', width: 'var(--size-filter)' },
  { key: 'credit', label: 'Sumas Haber', type: 'number', width: 'var(--size-filter)' },
  { key: 'debtor', label: 'Saldo Deudor', type: 'number', width: 'var(--size-filter)' },
  { key: 'creditor', label: 'Saldo Acreedor', type: 'number', width: 'var(--size-filter)' },
];

const LEVEL_OPTIONS: SelectOption<number>[] = Array.from({ length: TRIAL_BALANCE_MAX_LEVEL }, (_, i) => ({ value: i + 1, label: `Nivel ${i + 1}` }));

/**
 * CN-21 · The trial balance (HU-CON-18): the sums (Debe, Haber) and balances (Deudor, Acreedor) of every account of a fiscal year's months, rolled up to the
 * level asked, with the totals and whether the books balance. A postable account opens its ledger for the same range. Excel and PDF files are the legal book.
 */
@Component({
  selector: 'rs-trial-balance-page',
  imports: [
    ButtonComponent,
    CanDirective,
    EmptyStateIllustratedComponent,
    FieldComponent,
    IconComponent,
    NoteComponent,
    PageHeaderComponent,
    SelectComponent,
    SkeletonComponent,
    StatusPillComponent,
    SwitchComponent,
    TreeTableCellDirective,
    TreeTableComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './trial-balance.page.html',
  styleUrls: ['../accounting-list.scss', './books.scss'],
})
export class TrialBalancePage {
  private readonly api = inject(AccountingApi);
  private readonly router = inject(Router);
  private readonly toast = inject(ToastService);
  private readonly destroyRef = inject(DestroyRef);

  protected readonly breadcrumbs = [{ label: 'Inicio', link: '/' }, { label: 'Contabilidad', link: '/accounting' }, { label: 'Sumas y saldos' }];
  protected readonly columns = COLUMNS;
  protected readonly levelOptions = LEVEL_OPTIONS;
  protected readonly skeletonRows = Array.from({ length: 8 }, (_, i) => i);
  protected readonly signedMoney = signedMoney;

  protected readonly state = signal<LoadState>('loading');
  protected readonly errorMessage = signal('');
  protected readonly report = signal<TrialBalanceResponse | null>(null);

  protected readonly fiscalYears = signal<readonly FiscalYearItem[]>([]);
  protected readonly periods = signal<readonly AccountingPeriodItem[]>([]);
  protected readonly fiscalYearId = signal<string | null>(null);
  protected readonly fromPeriod = signal<string | null>(null);
  protected readonly toPeriod = signal<string | null>(null);
  protected readonly level = signal(TRIAL_BALANCE_MAX_LEVEL);
  protected readonly withoutMovement = signal(false);

  protected readonly expanded = signal<readonly string[]>([]);
  protected readonly exporting = signal<'xlsx' | 'pdf' | null>(null);
  protected readonly exportError = signal<string | null>(null);

  protected readonly yearOptions = computed<SelectOption<string>[]>(() => this.fiscalYears().map((year) => ({ value: year.id, label: `Gestión ${year.year}` })));
  protected readonly monthOptions = computed<SelectOption<string>[]>(() => this.periods().map((period) => ({ value: period.period, label: monthName(period.period) })));

  protected readonly treeRows = computed<TreeTableRow[]>(() =>
    (this.report()?.rows ?? []).map((row) => ({
      id: row.accountId,
      parentId: row.parentId,
      label: `${row.code} ${row.name}`,
      cells: { code: row.code, name: row.name, debit: signedMoney(row.debit), credit: signedMoney(row.credit), debtor: this.blankZero(row.debtor), creditor: this.blankZero(row.creditor) },
    })),
  );
  protected readonly totals = computed(() => this.report()?.totals ?? null);
  protected readonly postable = computed(() => new Map((this.report()?.rows ?? []).map((row) => [row.accountId, row.isPostable])));
  protected readonly rangeLabel = computed(() => {
    const report = this.report();
    return report ? `${monthName(report.fromPeriod)} a ${monthName(report.toPeriod)} de ${report.fiscalYear}` : '';
  });

  private request: Subscription | null = null;
  private periodsRequest: Subscription | null = null;

  constructor() {
    this.destroyRef.onDestroy(() => {
      this.request?.unsubscribe();
      this.periodsRequest?.unsubscribe();
    });
    this.api.fiscalYears().subscribe({
      next: (years) => {
        this.fiscalYears.set(years);
        const current = years.find((year) => today() >= year.startDate && today() <= year.endDate) ?? years[years.length - 1];
        if (!current) {
          // no fiscal year yet: the API answers with the reason
          this.load();
          return;
        }
        this.fiscalYearId.set(current.id);
        this.loadPeriods(current, true);
      },
      error: (err: unknown) => this.fail(problemOf(err)),
    });
  }

  protected setYear(id: unknown) {
    const year = this.fiscalYears().find((item) => item.id === id);
    if (!year) return;
    this.fiscalYearId.set(year.id);
    this.loadPeriods(year, true);
  }

  protected setFrom(period: unknown) {
    if (typeof period !== 'string') return;
    this.fromPeriod.set(period);
    if ((this.toPeriod() ?? '') < period) this.toPeriod.set(period);
    this.load();
  }

  protected setTo(period: unknown) {
    if (typeof period !== 'string') return;
    this.toPeriod.set(period);
    if ((this.fromPeriod() ?? '') > period) this.fromPeriod.set(period);
    this.load();
  }

  protected setLevel(level: unknown) {
    if (typeof level !== 'number') return;
    this.level.set(level);
    this.load();
  }

  protected setWithoutMovement(checked: boolean) {
    this.withoutMovement.set(checked);
    this.load();
  }

  protected expandAll() {
    this.expanded.set(treeParentIds(this.treeRows()));
  }

  protected collapseAll() {
    this.expanded.set([]);
  }

  /** A postable account opens its ledger for the range of the report. */
  protected openLedger(accountId: string) {
    const report = this.report();
    if (!report || !this.postable().get(accountId)) return;
    void this.router.navigate(['/accounting/ledger'], { queryParams: { account: accountId, from: report.from, to: report.to } });
  }

  protected isPostable(accountId: string): boolean {
    return this.postable().get(accountId) === true;
  }

  protected reload() {
    this.load();
  }

  protected export(format: 'xlsx' | 'pdf') {
    if (this.exporting()) return;
    this.exporting.set(format);
    this.exportError.set(null);
    this.api.exportTrialBalance(this.query(), format).subscribe({
      next: (blob) => {
        this.exporting.set(null);
        saveBlob(blob, `sumas-y-saldos-${this.report()?.fiscalYear ?? ''}.${format}`);
        this.toast.success('Sumas y saldos se descargó.');
      },
      error: (err: unknown) => {
        this.exporting.set(null);
        this.exportError.set(accountingMessage(problemOf(err)));
      },
    });
  }

  private blankZero(amount: string): string {
    return /^0+(\.0+)?$/.test(amount) ? '' : signedMoney(amount);
  }

  private loadPeriods(year: FiscalYearItem, resetRange: boolean) {
    // a quick change of year must not apply the periods of the previous one
    this.periodsRequest?.unsubscribe();
    this.periodsRequest = this.api.periods(year.id).subscribe({
      next: (periods) => {
        this.periods.set(periods);
        if (resetRange) {
          const now = today().slice(0, 7);
          this.fromPeriod.set(periods[0]?.period ?? null);
          this.toPeriod.set(periods.find((period) => period.period === now)?.period ?? periods[periods.length - 1]?.period ?? null);
        }
        this.load();
      },
      error: (err: unknown) => this.fail(problemOf(err)),
    });
  }

  private query(): TrialBalanceQuery {
    return {
      fromPeriod: this.fromPeriod() ?? undefined,
      toPeriod: this.toPeriod() ?? undefined,
      level: this.level(),
      withoutMovement: this.withoutMovement() || undefined,
    };
  }

  private load() {
    this.request?.unsubscribe();
    this.state.set('loading');
    this.request = this.api.trialBalance(this.query()).subscribe({
      next: (report) => {
        this.report.set(report);
        this.expanded.set(treeParentIds(report.rows.map((row) => ({ id: row.accountId, parentId: row.parentId }))));
        this.state.set('ready');
      },
      error: (err: unknown) => this.fail(problemOf(err)),
    });
  }

  private fail(problem: ReturnType<typeof problemOf>) {
    this.errorMessage.set(accountingMessage(problem));
    this.state.set(problem.status === 403 ? 'forbidden' : 'error');
  }
}
