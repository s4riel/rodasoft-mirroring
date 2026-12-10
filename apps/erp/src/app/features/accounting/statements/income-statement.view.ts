import { ChangeDetectionStrategy, Component, computed, DestroyRef, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { TRIAL_BALANCE_MAX_LEVEL, percentOf, type CostCenterItem, type IncomeStatementResponse } from '@rodasoft/domain';
import {
  ButtonComponent,
  CanDirective,
  DateRangePickerComponent,
  DateRangeValue,
  DocTableColumn,
  EmptyStateIllustratedComponent,
  FieldComponent,
  IconComponent,
  NoteComponent,
  SelectComponent,
  SelectOption,
  SkeletonComponent,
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
import { accountingMessage, formatDay } from '../accounting-format';
import { signedMoney } from '../books/book-format';
import { fileName, figure, percentText } from './statement-format';

type LoadState = 'loading' | 'ready' | 'error' | 'forbidden';

const ALL_CENTERS = 'all';
const LEVEL_OPTIONS: SelectOption<number>[] = Array.from({ length: TRIAL_BALANCE_MAX_LEVEL }, (_, i) => ({ value: i + 1, label: `Nivel ${i + 1}` }));

/** The subtotal that closes each block of the statement, after the block (`UNCLASSIFIED` is the last one before the tax). */
const SUBTOTAL_AFTER: Record<string, { label: string; key: keyof IncomeStatementResponse['subtotals'] }> = {
  SALES_DEDUCTIONS: { label: 'Ventas netas', key: 'netSales' },
  COST_OF_SALES: { label: 'Utilidad bruta', key: 'grossProfit' },
  OPERATING_EXPENSE: { label: 'Resultado operativo', key: 'operatingResult' },
  UNCLASSIFIED: { label: 'Resultado antes de impuestos', key: 'resultBeforeTax' },
};

/**
 * CN-23 · The income statement (HU-CON-20): net sales, cost of sales, gross profit, operating expenses, operating result, other income and expenses, the
 * IUE and the net result for a range inside one fiscal year, consolidated or for one cost center (a branch's cost center is that branch), with the
 * comparative against the same range one year earlier. An account opens its ledger for the same range.
 */
@Component({
  selector: 'rs-income-statement-view',
  imports: [
    ButtonComponent,
    CanDirective,
    DateRangePickerComponent,
    EmptyStateIllustratedComponent,
    FieldComponent,
    IconComponent,
    NoteComponent,
    SelectComponent,
    SkeletonComponent,
    SwitchComponent,
    TreeTableCellDirective,
    TreeTableComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './income-statement.view.html',
  styleUrls: ['../accounting-list.scss', '../books/books.scss', './statements.scss'],
})
export class IncomeStatementView {
  private readonly api = inject(AccountingApi);
  private readonly router = inject(Router);
  private readonly toast = inject(ToastService);
  private readonly destroyRef = inject(DestroyRef);

  protected readonly levelOptions = LEVEL_OPTIONS;
  protected readonly skeletonRows = Array.from({ length: 8 }, (_, i) => i);
  protected readonly signedMoney = signedMoney;
  protected readonly formatDay = formatDay;

  protected readonly state = signal<LoadState>('loading');
  protected readonly errorMessage = signal('');
  protected readonly statement = signal<IncomeStatementResponse | null>(null);

  protected readonly range = signal<DateRangeValue>({ from: null, to: null });
  protected readonly costCenter = signal(ALL_CENTERS);
  protected readonly centers = signal<readonly CostCenterItem[]>([]);
  protected readonly level = signal(TRIAL_BALANCE_MAX_LEVEL);
  protected readonly compare = signal(true);

  protected readonly expanded = signal<readonly string[]>([]);
  protected readonly exporting = signal<'xlsx' | 'pdf' | null>(null);
  protected readonly exportError = signal<string | null>(null);

  protected readonly centerOptions = computed<SelectOption<string>[]>(() => [
    { value: ALL_CENTERS, label: 'Consolidado' },
    ...this.centers().map((center) => ({ value: center.id, label: `${center.code} · ${center.name}` })),
  ]);

  protected readonly columns = computed<DocTableColumn[]>(() => {
    const statement = this.statement();
    const base: DocTableColumn[] = [
      { key: 'code', label: 'Código', width: 'var(--size-card-md)' },
      { key: 'name', label: 'Concepto', type: 'custom' },
      { key: 'current', label: statement ? `${formatDay(statement.from)} al ${formatDay(statement.to)}` : 'Actual', type: 'number', width: 'var(--size-filter)' },
      { key: 'ofSales', label: '% ventas', type: 'number', width: 'var(--size-card-md)' },
    ];
    if (!statement?.previousFrom || !statement.previousTo) return base;
    return [
      ...base,
      { key: 'previous', label: `${formatDay(statement.previousFrom)} al ${formatDay(statement.previousTo)}`, type: 'number', width: 'var(--size-filter)' },
      { key: 'variation', label: 'Variación', type: 'number', width: 'var(--size-filter)' },
      { key: 'pct', label: '%', type: 'number', width: 'var(--size-card-md)' },
    ];
  });

  /** Each block with its accounts, and the subtotals between them; a subtotal row carries `kind: 'subtotal'` so the name is drawn in bold. */
  protected readonly treeRows = computed<TreeTableRow[]>(() => {
    const statement = this.statement();
    if (!statement) return [];
    const netSales = statement.subtotals.netSales.current;
    const rows: TreeTableRow[] = [];
    const amounts = (amount: { current: string; previous: string | null; variation: string | null; variationPct: string | null }) => ({
      current: signedMoney(amount.current),
      ofSales: percentText(percentOf(amount.current, netSales)),
      previous: figure(amount.previous),
      variation: figure(amount.variation),
      pct: percentText(amount.variationPct),
    });
    const subtotal = (id: string, label: string, amount: Parameters<typeof amounts>[0]) =>
      rows.push({ id: `subtotal:${id}`, parentId: null, label, cells: { code: '', name: label, kind: 'subtotal', ...amounts(amount) } });
    for (const section of statement.sections) {
      if (section.rows.length > 0) {
        rows.push({ id: `section:${section.section}`, parentId: null, label: section.label, cells: { code: '', name: section.label, kind: 'section', ...amounts(section.total) } });
        const inSection = new Set(section.rows.map((row) => row.accountId));
        for (const row of section.rows) {
          rows.push({
            id: row.accountId as string,
            parentId: row.parentId && inSection.has(row.parentId) ? row.parentId : `section:${section.section}`,
            label: `${row.code} ${row.name}`,
            cells: { code: row.code, name: row.name, kind: 'account', ...amounts(row) },
          });
        }
      }
      const closing = SUBTOTAL_AFTER[section.section];
      if (closing) subtotal(closing.key, closing.label, statement.subtotals[closing.key]);
    }
    subtotal('netResult', 'Resultado neto', statement.subtotals.netResult);
    return rows;
  });

  protected readonly centerLabel = computed(() => {
    const center = this.statement()?.costCenter;
    return center ? `${center.code} · ${center.name}` : 'Consolidado';
  });

  private request: Subscription | null = null;

  constructor() {
    this.destroyRef.onDestroy(() => this.request?.unsubscribe());
    this.api.costCenters().subscribe({ next: (centers) => this.centers.set(centers), error: () => this.centers.set([]) });
    this.load();
  }

  protected setRange(range: DateRangeValue) {
    this.range.set(range);
    if (range.from && range.to) this.load();
  }

  protected setCenter(value: unknown) {
    if (typeof value !== 'string') return;
    this.costCenter.set(value);
    this.load();
  }

  protected setLevel(level: unknown) {
    if (typeof level !== 'number') return;
    this.level.set(level);
    this.load();
  }

  protected setCompare(checked: boolean) {
    this.compare.set(checked);
    this.load();
  }

  protected expandAll() {
    this.expanded.set(treeParentIds(this.treeRows()));
  }

  protected collapseAll() {
    this.expanded.set([]);
  }

  protected isAccount(row: { cells: Record<string, unknown> }): boolean {
    return row.cells['kind'] === 'account';
  }

  /** An account opens its ledger for the range of the statement. */
  protected openLedger(id: string) {
    const statement = this.statement();
    if (!statement || id.startsWith('section:') || id.startsWith('subtotal:')) return;
    void this.router.navigate(['/accounting/ledger'], { queryParams: { account: id, from: statement.from, to: statement.to } });
  }

  protected reload() {
    this.load();
  }

  protected export(format: 'xlsx' | 'pdf') {
    if (this.exporting()) return;
    this.exporting.set(format);
    this.exportError.set(null);
    this.api.exportIncomeStatement(this.query(), format).subscribe({
      next: (blob) => {
        this.exporting.set(null);
        const statement = this.statement();
        saveBlob(blob, fileName(`estado-de-resultados-${statement?.from ?? ''}-${statement?.to ?? ''}`, format));
        this.toast.success('El Estado de Resultados se descargó.');
      },
      error: (err: unknown) => {
        this.exporting.set(null);
        this.exportError.set(accountingMessage(problemOf(err)));
      },
    });
  }

  private query() {
    const { from, to } = this.range();
    return {
      from: from ?? undefined,
      to: to ?? undefined,
      costCenterId: this.costCenter() === ALL_CENTERS ? undefined : this.costCenter(),
      compare: this.compare() || undefined,
      level: this.level(),
    };
  }

  private load() {
    this.request?.unsubscribe();
    this.state.set('loading');
    this.request = this.api.incomeStatement(this.query()).subscribe({
      next: (statement) => {
        this.statement.set(statement);
        // the API picks the range of the current fiscal year the first time
        if (this.range().from !== statement.from || this.range().to !== statement.to) this.range.set({ from: statement.from, to: statement.to });
        this.expanded.set(treeParentIds(this.treeRows()));
        this.state.set('ready');
      },
      error: (err: unknown) => {
        const problem = problemOf(err);
        this.errorMessage.set(accountingMessage(problem));
        this.state.set(problem.status === 403 ? 'forbidden' : 'error');
      },
    });
  }
}
