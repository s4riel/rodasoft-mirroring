import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import {
  type YearCloseDetail,
  type YearCloseItemState,
  type YearCloseLinkTarget,
  validateCloseReason,
  VAT_PERIOD_REOPEN_REASON_MAX,
  VAT_PERIOD_REOPEN_REASON_MIN,
} from '@rodasoft/domain';
import {
  ButtonComponent,
  CanDirective,
  CheckboxComponent,
  type ChecklistItem,
  ChecklistComponent,
  type ChecklistState,
  DocTableCellDirective,
  type DocTableColumn,
  DocTableComponent,
  type DocTableRow,
  EmptyStateIllustratedComponent,
  FieldComponent,
  ModalComponent,
  NoteComponent,
  PageHeaderComponent,
  SkeletonComponent,
  StatusPillComponent,
  StepsComponent,
  TextareaDirective,
  ToastService,
} from '@rodasoft/ui';
import { problemOf } from '../../../core/api-error';
import { saveBlob } from '../../../core/file-download';
import { AccountingApi } from '../accounting-api.service';
import { accountingMessage, formatDay, formatInstant } from '../accounting-format';
import { money } from '../vouchers/voucher-format';

type LoadState = 'loading' | 'ready' | 'error' | 'forbidden' | 'missing';

const STEPS = ['Verificación', 'Asientos de cierre', 'Confirmar'] as const;

const ENTRY_COLUMNS: DocTableColumn[] = [
  { key: 'account', label: 'Cuenta', primary: true },
  { key: 'debit', label: 'Debe', type: 'number', width: 'var(--size-filter)' },
  { key: 'credit', label: 'Haber', type: 'number', width: 'var(--size-filter)' },
];

const REF_COLUMNS: DocTableColumn[] = [
  { key: 'number', label: 'Comprobante', type: 'custom', primary: true, width: 'var(--size-filter)' },
  { key: 'date', label: 'Fecha', width: 'var(--size-filter)' },
  { key: 'gloss', label: 'Glosa' },
  { key: 'total', label: 'Total', type: 'number', width: 'var(--size-filter)' },
];

const STATE_OF: Record<YearCloseItemState, ChecklistState> = { OK: 'ok', BLOCKER: 'blocker', WARNING: 'warning', NOT_APPLICABLE: 'na' };

/**
 * CN-27 · Year-end close (HU-CON-23). A wizard of three steps for an open year: the checklist, the two closing entries as they will be posted, and the
 * confirmation; "Cerrar gestión" is disabled while the checklist has blockers. A closed year shows who closed it, its two entries, the opening document of
 * the next year (PDF and Excel) and "Reabrir gestión", which asks for a reason.
 */
@Component({
  selector: 'rs-year-close-page',
  imports: [
    RouterLink,
    ButtonComponent,
    CanDirective,
    CheckboxComponent,
    ChecklistComponent,
    DocTableCellDirective,
    DocTableComponent,
    EmptyStateIllustratedComponent,
    FieldComponent,
    ModalComponent,
    NoteComponent,
    PageHeaderComponent,
    SkeletonComponent,
    StatusPillComponent,
    StepsComponent,
    TextareaDirective,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './year-close.page.html',
  styleUrls: ['../accounting-list.scss', './year-close.page.scss'],
})
export class YearClosePage {
  private readonly api = inject(AccountingApi);
  private readonly toast = inject(ToastService);
  private readonly fiscalYearId = inject(ActivatedRoute).snapshot.paramMap.get('fiscalYearId') ?? '';

  protected readonly steps = STEPS;
  protected readonly entryColumns = ENTRY_COLUMNS;
  protected readonly refColumns = REF_COLUMNS;
  protected readonly stateLabels: Record<ChecklistState, string> = { ok: 'Cumplido', blocker: 'Bloqueo', warning: 'Aviso', na: 'No aplica' };
  protected readonly skeletonRows = Array.from({ length: 5 }, (_, i) => i);
  protected readonly reasonMin = VAT_PERIOD_REOPEN_REASON_MIN;
  protected readonly reasonMax = VAT_PERIOD_REOPEN_REASON_MAX;
  protected readonly formatDay = formatDay;
  protected readonly formatInstant = formatInstant;
  protected readonly money = money;

  protected readonly state = signal<LoadState>('loading');
  protected readonly errorMessage = signal('');
  protected readonly detail = signal<YearCloseDetail | null>(null);
  protected readonly step = signal(1);
  protected readonly inflationConfirmed = signal(false);

  protected readonly confirmOpen = signal(false);
  protected readonly reopenOpen = signal(false);
  protected readonly reopenReason = signal('');
  protected readonly reasonError = signal<string | null>(null);
  protected readonly busy = signal(false);
  protected readonly downloading = signal(false);
  protected readonly actionError = signal<string | null>(null);

  protected readonly title = computed(() => `Cierre de la gestión ${this.detail()?.year ?? ''}`.trim());
  protected readonly breadcrumbs = computed(() => [
    { label: 'Inicio', link: '/' },
    { label: 'Contabilidad', link: '/accounting' },
    { label: 'Cierres', link: '/accounting/closings' },
    { label: this.title() },
  ]);

  protected readonly checklistItems = computed<ChecklistItem[]>(() => {
    const detail = this.detail();
    if (!detail) return [];
    return detail.checklist.items.map((item) => ({
      key: item.key,
      label: item.label,
      detail: item.state === 'NOT_APPLICABLE' ? (item.detail ?? item.help) : item.detail,
      state: STATE_OF[item.state],
      link: item.linkTarget && item.state !== 'OK' && item.state !== 'NOT_APPLICABLE' ? this.linkOf(item.linkTarget, detail) : null,
    }));
  });
  /** Closing needs the permission, a clean checklist and, when the UFV item only warns, the accountant's confirmation. */
  protected readonly canClose = computed(() => {
    const detail = this.detail();
    if (!detail || !detail.actions.includes('CLOSE') || !detail.checklist.canClose) return false;
    return !detail.checklist.needsInflationConfirmation || this.inflationConfirmed();
  });
  protected readonly canGoNext = computed(() => (this.detail()?.checklist.blockers.length ?? 1) === 0);
  protected readonly resultLabel = computed(() => {
    const detail = this.detail();
    if (!detail) return '';
    if (detail.resultKind === 'ZERO') return 'Resultado de la gestión: sin utilidad ni pérdida';
    return `${detail.resultKind === 'PROFIT' ? 'Utilidad' : 'Pérdida'} de la gestión: Bs ${money(detail.netResult)}`;
  });
  protected readonly previews = computed(() =>
    (this.detail()?.preview ?? []).map((entry) => ({
      key: entry.key,
      title: entry.key === 'RESULTS' ? 'Cierre de cuentas de resultado' : 'Traspaso a Resultados acumulados',
      date: entry.date,
      total: entry.debit,
      rows: entry.lines.map(
        (line): DocTableRow => ({ id: `${entry.key}-${line.accountId}`, cells: { account: `${line.code} ${line.name}`, debit: line.debit === '0.00' ? '' : money(line.debit), credit: line.credit === '0.00' ? '' : money(line.credit) } }),
      ),
    })),
  );
  protected readonly entryRows = computed<DocTableRow[]>(() =>
    (this.detail()?.entries ?? []).map((entry) => ({ id: entry.id, cells: { number: entry.number, date: formatDay(entry.date), gloss: entry.gloss, total: money(entry.total) } })),
  );

  constructor() {
    this.load();
  }

  protected load() {
    this.state.set('loading');
    this.api.yearClosing(this.fiscalYearId).subscribe({
      next: (detail) => {
        this.detail.set(detail);
        this.state.set('ready');
      },
      error: (err: unknown) => {
        const problem = problemOf(err);
        this.errorMessage.set(accountingMessage(problem));
        this.state.set(problem.status === 403 ? 'forbidden' : problem.status === 404 ? 'missing' : 'error');
      },
    });
  }

  protected go(step: number) {
    this.step.set(step);
  }

  protected askClose() {
    this.actionError.set(null);
    this.confirmOpen.set(true);
  }

  protected close() {
    const detail = this.detail();
    if (!detail || this.busy()) return;
    this.busy.set(true);
    this.actionError.set(null);
    this.api.closeYear(detail.fiscalYearId, detail.updatedAt, this.inflationConfirmed()).subscribe({
      next: (closed) => {
        this.busy.set(false);
        this.confirmOpen.set(false);
        this.detail.set(closed);
        this.toast.success(`La gestión ${closed.year} quedó cerrada.`);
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
    this.api.reopenYear(detail.fiscalYearId, reason, detail.updatedAt).subscribe({
      next: (reopened) => {
        this.busy.set(false);
        this.reopenOpen.set(false);
        this.detail.set(reopened);
        this.step.set(1);
        this.inflationConfirmed.set(false);
        this.toast.success(`La gestión ${reopened.year} se reabrió.`);
      },
      error: (err: unknown) => this.fail(err),
    });
  }

  protected download(format: 'pdf' | 'xlsx') {
    const detail = this.detail();
    if (!detail || this.downloading()) return;
    this.downloading.set(true);
    this.actionError.set(null);
    this.api.exportYearOpening(detail.fiscalYearId, format).subscribe({
      next: (blob) => {
        this.downloading.set(false);
        saveBlob(blob, `apertura-gestion-${detail.nextYear}.${format}`);
      },
      error: () => {
        this.downloading.set(false);
        this.actionError.set('No pudimos descargar el asiento de apertura. Inténtalo de nuevo.');
      },
    });
  }

  private fail(err: unknown) {
    this.busy.set(false);
    const problem = problemOf(err);
    this.actionError.set(accountingMessage(problem));
    // somebody else changed the year, or the checklist moved: show what it is now
    if (['FISCAL_YEAR_MODIFIED', 'FISCAL_YEAR_ALREADY_CLOSED', 'FISCAL_YEAR_NOT_CLOSED', 'YEAR_CLOSE_BLOCKED'].includes(problem.code ?? '')) {
      this.api.yearClosing(this.fiscalYearId).subscribe((fresh) => this.detail.set(fresh));
    }
  }

  private linkOf(target: YearCloseLinkTarget, detail: YearCloseDetail): { label: string; route: string } {
    switch (target) {
      case 'MONTH_CLOSINGS':
        return { label: 'Ir a Cierres', route: '/accounting/closings' };
      case 'IUE_PROVISION':
        return { label: 'Ver el F-500', route: `/accounting/taxes/F500/${detail.year}` };
      case 'JOURNAL_DRAFTS':
        return { label: 'Ver libro diario', route: '/accounting/entries' };
      case 'JOURNAL_ADJUSTMENTS':
        return { label: 'Crear comprobante', route: '/accounting/entries/new' };
      case 'FISCAL_YEARS':
        return { label: 'Ir a Gestiones', route: '/accounting/fiscal-years' };
    }
  }
}
