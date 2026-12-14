import { ChangeDetectionStrategy, Component, computed, DestroyRef, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { TRIAL_BALANCE_MAX_LEVEL, type BalanceSheetResponse } from '@rodasoft/domain';
import {
  ButtonComponent,
  CanDirective,
  DocTableColumn,
  EmptyStateIllustratedComponent,
  FieldComponent,
  IconComponent,
  InputDirective,
  NoteComponent,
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
import { accountingMessage, formatDay } from '../accounting-format';
import { signedMoney } from '../books/book-format';
import { fileName, figure, percentText } from './statement-format';

type LoadState = 'loading' | 'ready' | 'error' | 'forbidden';

const LEVEL_OPTIONS: SelectOption<number>[] = Array.from({ length: TRIAL_BALANCE_MAX_LEVEL }, (_, i) => ({ value: i + 1, label: `Nivel ${i + 1}` }));

/** The id of a row of the tree: the account, or a line the statement computes itself. */
const rowId = (row: { accountId: string | null; parentId: string | null; name: string }): string => row.accountId ?? `computed:${row.parentId ?? ''}:${row.name}`;

/**
 * CN-22 · The balance sheet (HU-CON-19): assets, liabilities and equity at a date, cut at a level, with the result of the year computed until the
 * year-end close exists, a comparative column against the same date one year earlier and whether the sheet balances. An account opens its ledger for the
 * fiscal year up to the date.
 */
@Component({
  selector: 'rs-balance-sheet-view',
  imports: [
    ButtonComponent,
    CanDirective,
    EmptyStateIllustratedComponent,
    FieldComponent,
    IconComponent,
    InputDirective,
    NoteComponent,
    SelectComponent,
    SkeletonComponent,
    StatusPillComponent,
    SwitchComponent,
    TreeTableCellDirective,
    TreeTableComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './balance-sheet.view.html',
  styleUrls: ['../accounting-list.scss', '../books/books.scss', './statements.scss'],
})
export class BalanceSheetView {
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
  protected readonly sheet = signal<BalanceSheetResponse | null>(null);

  /** Empty until the first answer: the API picks today, or the end of the last fiscal year. */
  protected readonly date = signal('');
  protected readonly level = signal(TRIAL_BALANCE_MAX_LEVEL);
  protected readonly compare = signal(true);

  protected readonly expanded = signal<readonly string[]>([]);
  protected readonly exporting = signal<'xlsx' | 'pdf' | null>(null);
  protected readonly exportError = signal<string | null>(null);

  protected readonly columns = computed<DocTableColumn[]>(() => {
    const sheet = this.sheet();
    const base: DocTableColumn[] = [
      { key: 'code', label: 'Código', width: 'var(--size-card-md)' },
      { key: 'name', label: 'Cuenta', type: 'custom' },
      { key: 'current', label: sheet ? formatDay(sheet.date) : 'Actual', type: 'number', width: 'var(--size-filter)' },
    ];
    if (!sheet?.previousDate) return base;
    return [
      ...base,
      { key: 'previous', label: formatDay(sheet.previousDate), type: 'number', width: 'var(--size-filter)' },
      { key: 'variation', label: 'Variación', type: 'number', width: 'var(--size-filter)' },
      { key: 'pct', label: '%', type: 'number', width: 'var(--size-card-md)' },
    ];
  });

  protected readonly treeRows = computed<TreeTableRow[]>(() =>
    (this.sheet()?.rows ?? []).map((row) => ({
      id: rowId(row),
      parentId: row.parentId,
      label: `${row.code} ${row.name}`.trim(),
      cells: {
        code: row.code,
        name: row.name,
        current: signedMoney(row.current),
        previous: figure(row.previous),
        variation: figure(row.variation),
        pct: percentText(row.variationPct),
      },
    })),
  );

  private request: Subscription | null = null;

  constructor() {
    this.destroyRef.onDestroy(() => this.request?.unsubscribe());
    this.load();
  }

  protected setDate(value: string) {
    if (!value) return;
    this.date.set(value);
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

  /** An account opens its ledger from the start of the fiscal year to the date of the sheet. */
  protected openLedger(id: string) {
    const sheet = this.sheet();
    if (!sheet || !this.isAccount(id)) return;
    void this.router.navigate(['/accounting/ledger'], { queryParams: { account: id, from: sheet.fiscalYearStart, to: sheet.date } });
  }

  protected isAccount(id: string): boolean {
    return !id.startsWith('computed:');
  }

  protected reload() {
    this.load();
  }

  protected export(format: 'xlsx' | 'pdf') {
    if (this.exporting()) return;
    this.exporting.set(format);
    this.exportError.set(null);
    this.api.exportBalanceSheet(this.query(), format).subscribe({
      next: (blob) => {
        this.exporting.set(null);
        saveBlob(blob, fileName(`balance-general-${this.sheet()?.date ?? ''}`, format));
        this.toast.success('El Balance General se descargó.');
      },
      error: (err: unknown) => {
        this.exporting.set(null);
        this.exportError.set(accountingMessage(problemOf(err)));
      },
    });
  }

  private query() {
    return { date: this.date() || undefined, level: this.level(), compare: this.compare() || undefined };
  }

  private load() {
    this.request?.unsubscribe();
    this.state.set('loading');
    this.request = this.api.balanceSheet(this.query()).subscribe({
      next: (sheet) => {
        this.sheet.set(sheet);
        this.date.set(sheet.date);
        this.expanded.set(treeParentIds(sheet.rows.map((row) => ({ id: rowId(row), parentId: row.parentId }))));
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
