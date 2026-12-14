import { ChangeDetectionStrategy, Component, computed, DestroyRef, effect, inject, input, signal, untracked } from '@angular/core';
import type { EquityChangesResponse } from '@rodasoft/domain';
import {
  ButtonComponent,
  CanDirective,
  DocTableColumn,
  DocTableComponent,
  DocTableRow,
  EmptyStateIllustratedComponent,
  IconComponent,
  NoteComponent,
  SkeletonComponent,
  StatusPillComponent,
  ToastService,
} from '@rodasoft/ui';
import type { Subscription } from 'rxjs';
import { problemOf } from '../../../core/api-error';
import { saveBlob } from '../../../core/file-download';
import { AccountingApi } from '../accounting-api.service';
import { accountingMessage } from '../accounting-format';
import { signedMoney } from '../books/book-format';
import { fileName } from './statement-format';

type LoadState = 'loading' | 'ready' | 'error' | 'forbidden';

/**
 * CN-24 · Changes in equity (HU-CON-21): one column per equity group (capital, reserves, retained results, result of the year) and one row per kind of
 * movement, from the opening balance to the closing balance, for the fiscal year chosen on the statements page.
 */
@Component({
  selector: 'rs-equity-changes-view',
  imports: [ButtonComponent, CanDirective, DocTableComponent, EmptyStateIllustratedComponent, IconComponent, NoteComponent, SkeletonComponent, StatusPillComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './equity-changes.view.html',
  styleUrls: ['../accounting-list.scss', '../books/books.scss', './statements.scss'],
})
export class EquityChangesView {
  private readonly api = inject(AccountingApi);
  private readonly toast = inject(ToastService);
  private readonly destroyRef = inject(DestroyRef);

  /** The fiscal year to report; the API takes the current one when empty. */
  readonly fiscalYearId = input<string | undefined>(undefined);

  protected readonly skeletonRows = Array.from({ length: 6 }, (_, i) => i);
  protected readonly state = signal<LoadState>('loading');
  protected readonly errorMessage = signal('');
  protected readonly report = signal<EquityChangesResponse | null>(null);
  protected readonly exporting = signal<'xlsx' | 'pdf' | null>(null);
  protected readonly exportError = signal<string | null>(null);

  protected readonly columns = computed<DocTableColumn[]>(() => [
    { key: 'label', label: 'Concepto' },
    ...(this.report()?.columns ?? []).map((column) => ({ key: column.key, label: `${column.code} ${column.name}`, type: 'number' as const })),
    { key: 'total', label: 'Total', type: 'number' as const },
  ]);

  protected readonly rows = computed<DocTableRow[]>(() => {
    const report = this.report();
    if (!report) return [];
    return report.rows.map((row) => ({
      id: row.key,
      label: row.label,
      cells: {
        label: row.label,
        ...Object.fromEntries(report.columns.map((column, i) => [column.key, signedMoney(row.cells[i] ?? '0.00')])),
        total: signedMoney(row.total),
      },
    }));
  });

  private request: Subscription | null = null;

  constructor() {
    this.destroyRef.onDestroy(() => this.request?.unsubscribe());
    // loads on creation and again when the fiscal year changes
    effect(() => {
      const id = this.fiscalYearId();
      untracked(() => this.load(id));
    });
  }

  protected reload() {
    this.load(this.fiscalYearId());
  }

  protected export(format: 'xlsx' | 'pdf') {
    if (this.exporting()) return;
    this.exporting.set(format);
    this.exportError.set(null);
    this.api.exportEquityChanges(this.fiscalYearId(), format).subscribe({
      next: (blob) => {
        this.exporting.set(null);
        saveBlob(blob, fileName(`evolucion-del-patrimonio-${this.report()?.fiscalYear ?? ''}`, format));
        this.toast.success('La Evolución del Patrimonio se descargó.');
      },
      error: (err: unknown) => {
        this.exporting.set(null);
        this.exportError.set(accountingMessage(problemOf(err)));
      },
    });
  }

  private load(fiscalYearId: string | undefined) {
    this.request?.unsubscribe();
    this.state.set('loading');
    this.request = this.api.equityChanges(fiscalYearId).subscribe({
      next: (report) => {
        this.report.set(report);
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
