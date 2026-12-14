import { ChangeDetectionStrategy, Component, computed, DestroyRef, effect, inject, input, signal, untracked } from '@angular/core';
import type { CashFlowResponse, CashFlowSection } from '@rodasoft/domain';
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

const COLUMNS: DocTableColumn[] = [
  { key: 'concept', label: 'Concepto' },
  { key: 'amount', label: 'Importe', type: 'number', width: 'var(--size-filter)' },
];

/**
 * CN-25 · The cash flow (HU-CON-21), indirect method: the net result adjusted by the non-cash items and the working capital gives the operating
 * activities; investing and financing follow; the net change must equal the change of the cash accounts. Accounts that moved without a cash flow class are
 * listed so the accountant classifies them.
 */
@Component({
  selector: 'rs-cash-flow-view',
  imports: [ButtonComponent, CanDirective, DocTableComponent, EmptyStateIllustratedComponent, IconComponent, NoteComponent, SkeletonComponent, StatusPillComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './cash-flow.view.html',
  styleUrls: ['../accounting-list.scss', '../books/books.scss', './statements.scss'],
})
export class CashFlowView {
  private readonly api = inject(AccountingApi);
  private readonly toast = inject(ToastService);
  private readonly destroyRef = inject(DestroyRef);

  /** The fiscal year to report; the API takes the current one when empty. */
  readonly fiscalYearId = input<string | undefined>(undefined);

  protected readonly columns = COLUMNS;
  protected readonly signedMoney = signedMoney;
  protected readonly skeletonRows = Array.from({ length: 6 }, (_, i) => i);
  protected readonly state = signal<LoadState>('loading');
  protected readonly errorMessage = signal('');
  protected readonly report = signal<CashFlowResponse | null>(null);
  protected readonly exporting = signal<'xlsx' | 'pdf' | null>(null);
  protected readonly exportError = signal<string | null>(null);

  protected readonly isBalanced = computed(() => /^-?0+(\.0+)?$/.test(this.report()?.difference ?? ''));

  protected readonly rows = computed<DocTableRow[]>(() => {
    const report = this.report();
    if (!report) return [];
    const rows: DocTableRow[] = [];
    const add = (id: string, concept: string, amount: string) => rows.push({ id, label: concept, cells: { concept, amount: amount === '' ? '' : signedMoney(amount) } });
    const section = (id: string, title: string, data: CashFlowSection) => {
      add(`${id}:title`, title, '');
      for (const line of data.lines) add(`${id}:${line.accountId}`, `${line.code} ${line.name}`, line.amount);
      add(`${id}:total`, `Total: ${title}`, data.total);
    };
    add('net-result', 'Resultado neto de la gestión', report.netResult);
    section('adjustments', 'Ajustes que no son efectivo', report.adjustments);
    section('working-capital', 'Cambios en el capital de trabajo', report.workingCapital);
    add('operating', 'Flujo de efectivo de actividades de operación', report.operatingTotal);
    section('investing', 'Actividades de inversión', report.investing);
    section('financing', 'Actividades de financiamiento', report.financing);
    add('net-change', 'Variación neta del efectivo', report.netChange);
    return rows;
  });

  private request: Subscription | null = null;

  constructor() {
    this.destroyRef.onDestroy(() => this.request?.unsubscribe());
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
    this.api.exportCashFlow(this.fiscalYearId(), format).subscribe({
      next: (blob) => {
        this.exporting.set(null);
        saveBlob(blob, fileName(`flujo-de-efectivo-${this.report()?.fiscalYear ?? ''}`, format));
        this.toast.success('El Flujo de Efectivo se descargó.');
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
    this.request = this.api.cashFlow(fiscalYearId).subscribe({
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
