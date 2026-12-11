import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ENTRY_SOURCE_LABELS, REVERSAL_REASON_MAX, REVERSAL_REASON_MIN, type PendingPostingItem } from '@rodasoft/domain';
import {
  ButtonComponent,
  CanDirective,
  DocTableCellDirective,
  DocTableColumn,
  DocTableComponent,
  DocTableRow,
  EmptyStateIllustratedComponent,
  FieldComponent,
  ModalComponent,
  NoteComponent,
  PageHeaderComponent,
  SelectComponent,
  SelectOption,
  SkeletonComponent,
  TextareaDirective,
  ToastService,
} from '@rodasoft/ui';
import { problemOf } from '../../../core/api-error';
import { AccountingApi } from '../accounting-api.service';
import { accountingMessage, formatDay, formatInstant } from '../accounting-format';
import { PendingCountStore } from './pending-count.store';
import { pendingReasonText } from './voucher-format';

type LoadState = 'loading' | 'ready' | 'error' | 'forbidden';
type StatusFilter = 'WAITING' | 'RESOLVED' | 'DISMISSED' | 'ALL';

const COLUMNS: DocTableColumn[] = [
  { key: 'document', label: 'Documento', type: 'custom', width: 'var(--size-card-md)' },
  { key: 'date', label: 'Fecha', width: 'var(--size-filter)' },
  { key: 'reason', label: 'Por qué espera', type: 'custom' },
  { key: 'attempts', label: 'Intentos', type: 'number', width: 'var(--size-filter)' },
  { key: 'actions', label: '', type: 'custom', action: true, align: 'end', width: 'var(--size-card-md)' },
];

const STATUS_OPTIONS: SelectOption<StatusFilter>[] = [
  { value: 'WAITING', label: 'En espera' },
  { value: 'RESOLVED', label: 'Resueltos' },
  { value: 'DISMISSED', label: 'Descartados' },
  { value: 'ALL', label: 'Todos' },
];

/**
 * CN-11 · "En espera" (HU-CON-02): the documents whose automatic entry could not be written, each with the reason in words an accountant acts on. After fixing
 * the cause (a mapping, an inactive account, a closed month) "Reintentar" asks the worker to build the entry again; "Descartar" closes the item with a reason.
 */
@Component({
  selector: 'rs-pending-page',
  imports: [
    ButtonComponent,
    CanDirective,
    DocTableCellDirective,
    DocTableComponent,
    EmptyStateIllustratedComponent,
    FieldComponent,
    ModalComponent,
    NoteComponent,
    PageHeaderComponent,
    RouterLink,
    SelectComponent,
    SkeletonComponent,
    TextareaDirective,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './pending.page.html',
  styleUrls: ['../accounting-list.scss', './vouchers.scss'],
})
export class PendingPage {
  private readonly api = inject(AccountingApi);
  private readonly toast = inject(ToastService);
  private readonly count = inject(PendingCountStore);

  protected readonly breadcrumbs = [{ label: 'Inicio', link: '/' }, { label: 'Contabilidad', link: '/accounting' }, { label: 'En espera' }];
  protected readonly columns = COLUMNS;
  protected readonly statusOptions = STATUS_OPTIONS;
  protected readonly sourceLabels = ENTRY_SOURCE_LABELS;
  protected readonly reasonMin = REVERSAL_REASON_MIN;
  protected readonly reasonMax = REVERSAL_REASON_MAX;
  protected readonly skeletonRows = Array.from({ length: 4 }, (_, i) => i);
  protected readonly pendingReasonText = pendingReasonText;
  protected formatInstant = formatInstant;

  protected readonly state = signal<LoadState>('loading');
  protected readonly errorMessage = signal('');
  protected readonly items = signal<readonly PendingPostingItem[]>([]);
  protected readonly status = signal<StatusFilter>('WAITING');
  protected readonly retrying = signal<string | null>(null);
  protected readonly actionError = signal<string | null>(null);

  protected readonly dismissing = signal<PendingPostingItem | null>(null);
  protected readonly dismissOpen = signal(false);
  protected readonly dismissReason = signal('');
  protected readonly dismissError = signal<string | null>(null);
  protected readonly dismissBusy = signal(false);

  protected readonly rows = computed<DocTableRow[]>(() =>
    this.items().map((item) => ({
      id: item.id,
      label: item.source.number ?? item.id,
      cells: {
        document: null,
        date: formatDay(item.sourceDate),
        reason: null,
        attempts: item.attempts,
        actions: null,
      },
    })),
  );

  constructor() {
    this.load();
  }

  protected load() {
    this.state.set('loading');
    this.api.pendingPostings(this.status()).subscribe({
      next: (response) => {
        this.items.set(response.items);
        this.count.waiting.set(response.waiting);
        this.state.set('ready');
      },
      error: (err: unknown) => {
        const problem = problemOf(err);
        this.errorMessage.set(accountingMessage(problem));
        this.state.set(problem.status === 403 ? 'forbidden' : 'error');
      },
    });
  }

  protected setStatus(value: StatusFilter | null) {
    this.status.set(value ?? 'WAITING');
    this.load();
  }

  protected itemOf(id: string): PendingPostingItem | undefined {
    return this.items().find((item) => item.id === id);
  }

  protected retry(item: PendingPostingItem) {
    if (this.retrying()) return;
    this.retrying.set(item.id);
    this.actionError.set(null);
    this.api.retryPending(item.id).subscribe({
      next: () => {
        this.retrying.set(null);
        this.toast.success('Reintento enviado. Si ya se corrigió la causa, el asiento aparece en el libro diario en unos segundos.');
        this.load();
      },
      error: (err: unknown) => {
        this.retrying.set(null);
        this.actionError.set(accountingMessage(problemOf(err)));
        this.load();
      },
    });
  }

  protected askDismiss(item: PendingPostingItem) {
    this.dismissing.set(item);
    this.dismissReason.set('');
    this.dismissError.set(null);
    this.dismissOpen.set(true);
  }

  protected dismiss() {
    const item = this.dismissing();
    const reason = this.dismissReason().trim();
    if (!item || this.dismissBusy()) return;
    if (reason.length < REVERSAL_REASON_MIN || reason.length > REVERSAL_REASON_MAX) {
      this.dismissError.set(`Escribe el motivo: entre ${REVERSAL_REASON_MIN} y ${REVERSAL_REASON_MAX} caracteres.`);
      return;
    }
    this.dismissBusy.set(true);
    this.dismissError.set(null);
    this.api.dismissPending(item.id, { reason }).subscribe({
      next: () => {
        this.dismissBusy.set(false);
        this.dismissOpen.set(false);
        this.toast.success('El documento se descartó de la lista de espera.');
        this.load();
      },
      error: (err: unknown) => {
        this.dismissBusy.set(false);
        this.dismissError.set(accountingMessage(problemOf(err)));
      },
    });
  }
}
