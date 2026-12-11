import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import {
  type MonthCloseDetail,
  type MonthCloseLinkTarget,
  type MonthCloseListResponse,
  type MonthCloseRow,
  type MonthCloseItemState,
  validateCloseReason,
  VAT_PERIOD_REOPEN_REASON_MAX,
  VAT_PERIOD_REOPEN_REASON_MIN,
} from '@rodasoft/domain';
import {
  ButtonComponent,
  CanDirective,
  type ChecklistItem,
  ChecklistComponent,
  type ChecklistState,
  DocTableCellDirective,
  type DocTableColumn,
  DocTableComponent,
  type DocTableRow,
  DrawerComponent,
  EmptyStateIllustratedComponent,
  FieldComponent,
  ModalComponent,
  NoteComponent,
  PageHeaderComponent,
  SelectComponent,
  type SelectOption,
  SkeletonComponent,
  TextareaDirective,
  ToastService,
} from '@rodasoft/ui';
import { problemOf } from '../../../core/api-error';
import { AccountingApi } from '../accounting-api.service';
import { accountingMessage, formatInstant, periodLabel } from '../accounting-format';

type LoadState = 'loading' | 'ready' | 'error' | 'forbidden';

const COLUMNS: DocTableColumn[] = [
  { key: 'period', label: 'Mes' },
  { key: 'status', label: 'Estado', type: 'status', width: 'var(--size-filter)' },
  { key: 'closed', label: 'Cerrado por / el', width: 'var(--size-card-md)' },
  { key: 'pending', label: 'Pendientes' },
  { key: 'actions', label: '', type: 'custom', action: true, align: 'end', width: 'var(--size-filter)' },
];

const STATE_OF: Record<MonthCloseItemState, ChecklistState> = { OK: 'ok', BLOCKER: 'blocker', WARNING: 'warning', NOT_APPLICABLE: 'na' };
const LINKS: Record<MonthCloseLinkTarget, { label: string; route: string }> = {
  PENDING_POSTINGS: { label: 'Ver en espera', route: '/accounting/pending' },
  JOURNAL_DRAFTS: { label: 'Ver libro diario', route: '/accounting/entries' },
  VAT_PERIODS: { label: 'Ver períodos IVA', route: '/invoicing/books/periods' },
  BANKS: { label: 'Ver bancos', route: '/accounting/banks' },
  FIXED_ASSETS: { label: 'Depreciar activos', route: '/accounting/assets/depreciation' },
};

/**
 * CN-26 · Monthly close (HU-CON-06). The 12 months of a fiscal year with their state; a row opens the month in a drawer with its checklist.
 * "Cerrar mes" is disabled while the checklist has blockers (warnings only inform) and asks for a confirmation; "Reabrir" needs a reason.
 */
@Component({
  selector: 'rs-closings-page',
  imports: [
    RouterLink,
    ButtonComponent,
    CanDirective,
    ChecklistComponent,
    DocTableCellDirective,
    DocTableComponent,
    DrawerComponent,
    EmptyStateIllustratedComponent,
    FieldComponent,
    ModalComponent,
    NoteComponent,
    PageHeaderComponent,
    SelectComponent,
    SkeletonComponent,
    TextareaDirective,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './closings.page.html',
  styleUrl: '../accounting-list.scss',
})
export class ClosingsPage {
  private readonly api = inject(AccountingApi);
  private readonly toast = inject(ToastService);

  protected readonly breadcrumbs = [{ label: 'Inicio', link: '/' }, { label: 'Contabilidad', link: '/accounting' }, { label: 'Cierres' }];
  protected readonly columns = COLUMNS;
  protected readonly stateLabels: Record<ChecklistState, string> = { ok: 'Cumplido', blocker: 'Bloqueo', warning: 'Aviso', na: 'No aplica' };
  protected readonly skeletonRows = Array.from({ length: 6 }, (_, i) => i);
  protected readonly reasonMin = VAT_PERIOD_REOPEN_REASON_MIN;
  protected readonly reasonMax = VAT_PERIOD_REOPEN_REASON_MAX;
  protected readonly periodLabel = periodLabel;
  protected readonly formatInstant = formatInstant;

  protected readonly state = signal<LoadState>('loading');
  protected readonly errorMessage = signal('');
  protected readonly data = signal<MonthCloseListResponse | null>(null);
  protected readonly yearOptions = signal<readonly SelectOption<string>[]>([]);
  protected readonly yearId = signal<string | null>(null);

  protected readonly drawerOpen = signal(false);
  protected readonly detail = signal<MonthCloseDetail | null>(null);
  protected readonly detailLoading = signal(false);
  protected readonly detailError = signal<string | null>(null);

  protected readonly confirmCloseOpen = signal(false);
  protected readonly reopenOpen = signal(false);
  protected readonly reopenReason = signal('');
  protected readonly busy = signal(false);
  protected readonly actionError = signal<string | null>(null);
  protected readonly reasonError = signal<string | null>(null);

  protected readonly rows = computed<DocTableRow[]>(() =>
    (this.data()?.items ?? []).map((row) => ({
      id: row.period,
      label: periodLabel(row.period),
      cells: {
        period: periodLabel(row.period),
        status: row.status === 'OPEN' ? { label: 'Abierto', status: 'success' as const } : { label: 'Cerrado', status: 'idle' as const },
        closed: row.status === 'CLOSED' ? `${row.closedByName ?? '—'} · ${formatInstant(row.closedAt)}` : '—',
        pending: this.pendingText(row),
        actions: null,
      },
    })),
  );

  protected readonly checklistItems = computed<ChecklistItem[]>(() =>
    (this.detail()?.checklist.items ?? []).map((item) => ({
      key: item.key,
      label: item.label,
      detail: item.state === 'NOT_APPLICABLE' ? item.help : item.detail,
      state: STATE_OF[item.state],
      link: item.linkTarget && item.state !== 'OK' ? LINKS[item.linkTarget] : null,
    })),
  );
  protected readonly canClose = computed(() => (this.detail()?.actions.includes('CLOSE') ?? false) && (this.detail()?.checklist.canClose ?? false));

  constructor() {
    this.load();
  }

  protected load(fiscalYearId?: string) {
    this.state.set('loading');
    this.api.closings(fiscalYearId).subscribe({
      next: (data) => {
        this.data.set(data);
        this.yearId.set(data.fiscalYearId);
        this.state.set('ready');
      },
      error: (err: unknown) => {
        const problem = problemOf(err);
        this.errorMessage.set(accountingMessage(problem));
        this.state.set(problem.status === 403 ? 'forbidden' : 'error');
      },
    });
    if (this.yearOptions().length === 0) {
      this.api.fiscalYears().subscribe({
        next: (years) => this.yearOptions.set(years.map((year) => ({ value: year.id, label: `Gestión ${year.year}` }))),
        error: () => this.yearOptions.set([]),
      });
    }
  }

  protected onYear(value: unknown) {
    if (typeof value === 'string' && value !== this.yearId()) this.load(value);
  }

  protected rowOf(period: string): MonthCloseRow | undefined {
    return this.data()?.items.find((row) => row.period === period);
  }

  protected open(period: string) {
    this.drawerOpen.set(true);
    this.loadDetail(period);
  }

  private loadDetail(period: string) {
    this.detailLoading.set(true);
    this.detailError.set(null);
    this.actionError.set(null);
    this.api.closing(period).subscribe({
      next: (detail) => {
        this.detail.set(detail);
        this.detailLoading.set(false);
      },
      error: (err: unknown) => {
        this.detailLoading.set(false);
        this.detailError.set(accountingMessage(problemOf(err)));
      },
    });
  }

  protected askClose() {
    this.actionError.set(null);
    this.confirmCloseOpen.set(true);
  }

  protected close() {
    const detail = this.detail();
    if (!detail || this.busy()) return;
    this.busy.set(true);
    this.actionError.set(null);
    this.api.closeMonth(detail.period, detail.updatedAt).subscribe({
      next: (closed) => {
        this.busy.set(false);
        this.confirmCloseOpen.set(false);
        this.detail.set(closed);
        this.toast.success(`${periodLabel(closed.period)} quedó cerrado.`);
        this.refreshList();
      },
      error: (err: unknown) => this.fail(err),
    });
  }

  protected askReopen() {
    this.reopenReason.set('');
    this.reasonError.set(null);
    this.actionError.set(null);
    this.reopenOpen.set(true);
  }

  protected reopen() {
    const detail = this.detail();
    if (!detail || this.busy()) return;
    const reason = this.reopenReason().trim();
    if (validateCloseReason(reason).length > 0) {
      this.reasonError.set(`Escribe el motivo: entre ${this.reasonMin} y ${this.reasonMax} caracteres.`);
      return;
    }
    this.busy.set(true);
    this.reasonError.set(null);
    this.actionError.set(null);
    this.api.reopenMonth(detail.period, reason, detail.updatedAt).subscribe({
      next: (reopened) => {
        this.busy.set(false);
        this.reopenOpen.set(false);
        this.detail.set(reopened);
        this.toast.success(`${periodLabel(reopened.period)} se reabrió.`);
        this.refreshList();
      },
      error: (err: unknown) => this.fail(err),
    });
  }

  private fail(err: unknown) {
    this.busy.set(false);
    const problem = problemOf(err);
    this.actionError.set(accountingMessage(problem));
    // somebody else changed the month: show what it is now
    if (problem.code === 'PERIOD_MODIFIED' || problem.code === 'ACCOUNTING_PERIOD_ALREADY_CLOSED' || problem.code === 'ACCOUNTING_PERIOD_NOT_CLOSED') {
      const period = this.detail()?.period;
      if (period) this.api.closing(period).subscribe((fresh) => this.detail.set(fresh));
      this.refreshList();
    }
  }

  private refreshList() {
    this.api.closings(this.yearId() ?? undefined).subscribe((data) => this.data.set(data));
  }

  private pendingText(row: MonthCloseRow): string {
    if (row.status === 'CLOSED') return row.waitingCount > 0 ? `${row.waitingCount} ${row.waitingCount === 1 ? 'evento espera' : 'eventos esperan'} este mes` : '—';
    const parts: string[] = [];
    if (row.blockerCount > 0) parts.push(`${row.blockerCount} ${row.blockerCount === 1 ? 'bloqueo' : 'bloqueos'}`);
    if (row.warningCount > 0) parts.push(`${row.warningCount} ${row.warningCount === 1 ? 'aviso' : 'avisos'}`);
    return parts.length > 0 ? parts.join(' · ') : 'Listo para cerrar';
  }
}
