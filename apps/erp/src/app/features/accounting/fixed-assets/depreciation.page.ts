import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ASSET_REASON_MAX, ASSET_REASON_MIN, DEPRECIATION_RUN_STATUS_LABELS, type DepreciationPreviewResponse, type DepreciationRunRow } from '@rodasoft/domain';
import {
  ButtonComponent,
  CanDirective,
  DocTableCellDirective,
  DocTableColumn,
  DocTableComponent,
  DocTableRow,
  EmptyStateIllustratedComponent,
  FieldComponent,
  InputDirective,
  ModalComponent,
  NoteComponent,
  PageHeaderComponent,
  SkeletonComponent,
  Status,
  TextareaDirective,
  ToastService,
} from '@rodasoft/ui';
import { problemOf } from '../../../core/api-error';
import { accountingMessage, periodLabel } from '../accounting-format';
import { FixedAssetsApi } from './fixed-assets-api.service';
import { bs, money } from './fixed-assets-format';

type LoadState = 'loading' | 'ready' | 'error' | 'forbidden';

const PREVIEW_COLUMNS: DocTableColumn[] = [
  { key: 'number', label: 'N.°', type: 'custom', width: 'var(--size-filter)' },
  { key: 'name', label: 'Activo' },
  { key: 'category', label: 'Categoría' },
  { key: 'costCenter', label: 'Centro de costo' },
  { key: 'amount', label: 'Depreciación (Bs)', type: 'number', width: 'var(--size-filter)' },
  { key: 'accumulatedAfter', label: 'Acumulada (Bs)', type: 'number', width: 'var(--size-filter)' },
  { key: 'bookValueAfter', label: 'Valor en libros (Bs)', type: 'number', width: 'var(--size-filter)' },
];

const RUN_COLUMNS: DocTableColumn[] = [
  { key: 'period', label: 'Mes' },
  { key: 'status', label: 'Estado', type: 'status', width: 'var(--size-filter)' },
  { key: 'assetCount', label: 'Activos', type: 'number', width: 'var(--size-filter)' },
  { key: 'total', label: 'Total (Bs)', type: 'number', width: 'var(--size-filter)' },
  { key: 'entry', label: 'Asiento', type: 'custom', width: 'var(--size-filter)' },
  { key: 'actions', label: '', type: 'custom', width: 'var(--size-filter)' },
];

/** CN-34 · Depreciación (HU-CON-30): the month to depreciate with its preview, the posting of the run and the runs already made. */
@Component({
  selector: 'rs-depreciation-page',
  imports: [
    ButtonComponent,
    CanDirective,
    DocTableCellDirective,
    DocTableComponent,
    EmptyStateIllustratedComponent,
    FieldComponent,
    InputDirective,
    ModalComponent,
    NoteComponent,
    PageHeaderComponent,
    RouterLink,
    SkeletonComponent,
    TextareaDirective,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './depreciation.page.html',
  styleUrl: './fixed-assets.scss',
})
export class DepreciationPage {
  private readonly api = inject(FixedAssetsApi);
  private readonly toast = inject(ToastService);

  protected readonly breadcrumbs = [{ label: 'Inicio', link: '/' }, { label: 'Contabilidad', link: '/accounting' }, { label: 'Activos fijos', link: '/accounting/assets' }, { label: 'Depreciación' }];
  protected readonly skeletonRows = Array.from({ length: 3 }, (_, i) => i);
  protected readonly previewColumns = PREVIEW_COLUMNS;
  protected readonly runColumns = RUN_COLUMNS;
  protected readonly reasonMax = ASSET_REASON_MAX;
  protected readonly reasonMin = ASSET_REASON_MIN;
  protected readonly bs = bs;
  protected readonly periodLabel = periodLabel;
  protected readonly accountingMessage = (code: string): string => accountingMessage({ code, message: code });

  protected readonly state = signal<LoadState>('loading');
  protected readonly errorMessage = signal('');
  protected readonly runs = signal<readonly DepreciationRunRow[]>([]);
  protected readonly period = signal('');
  protected readonly preview = signal<DepreciationPreviewResponse | null>(null);
  protected readonly previewState = signal<'idle' | 'loading' | 'error'>('idle');

  // the confirmation of the run and the cancellation of one
  protected readonly confirmOpen = signal(false);
  protected readonly posting = signal(false);
  protected readonly postError = signal<string | null>(null);
  protected readonly cancelOpen = signal(false);
  protected readonly cancelTarget = signal<DepreciationRunRow | null>(null);
  protected readonly cancelReason = signal('');
  protected readonly cancelling = signal(false);
  protected readonly cancelError = signal<string | null>(null);

  protected readonly canPost = computed(() => {
    const preview = this.preview();
    return !!preview && preview.blocked === null && preview.lines.length > 0;
  });
  protected readonly canCancel = computed(() => this.cancelReason().trim().length >= ASSET_REASON_MIN);
  protected readonly previewRows = computed<DocTableRow[]>(() =>
    (this.preview()?.lines ?? []).map((line) => ({
      id: line.assetId,
      label: line.number,
      cells: {
        number: line.number,
        name: line.name,
        category: line.categoryName,
        costCenter: line.costCenterName ?? '—',
        amount: money(line.amount),
        accumulatedAfter: money(line.accumulatedAfter),
        bookValueAfter: money(line.bookValueAfter),
      },
    })),
  );
  protected readonly runRows = computed<DocTableRow[]>(() =>
    this.runs().map((run) => ({
      id: run.id,
      label: run.period,
      cells: {
        period: periodLabel(run.period),
        status: { label: DEPRECIATION_RUN_STATUS_LABELS[run.status], status: (run.status === 'POSTED' ? 'success' : 'idle') as Status },
        assetCount: String(run.assetCount),
        total: money(run.total),
        entry: run.entry?.number ?? '',
      },
    })),
  );
  protected readonly runById = computed(() => new Map(this.runs().map((run) => [run.id, run])));

  constructor() {
    this.load();
  }

  protected load() {
    this.state.set('loading');
    this.api.runs().subscribe({
      next: (response) => {
        this.runs.set(response.rows);
        if (!this.period()) this.period.set(response.suggestedPeriod);
        this.state.set('ready');
        this.loadPreview();
      },
      error: (err: unknown) => {
        const problem = problemOf(err);
        this.errorMessage.set(accountingMessage(problem));
        this.state.set(problem.status === 403 ? 'forbidden' : 'error');
      },
    });
  }

  protected setPeriod(period: string) {
    this.period.set(period);
    this.loadPreview();
  }

  protected loadPreview() {
    const period = this.period();
    if (!/^\d{4}-\d{2}$/.test(period)) {
      this.preview.set(null);
      return;
    }
    this.previewState.set('loading');
    this.api.preview(period).subscribe({
      next: (preview) => {
        this.preview.set(preview);
        this.previewState.set('idle');
      },
      error: (err: unknown) => {
        this.preview.set(null);
        this.errorMessage.set(accountingMessage(problemOf(err)));
        this.previewState.set('error');
      },
    });
  }

  protected post() {
    if (!this.canPost() || this.posting()) return;
    this.posting.set(true);
    this.postError.set(null);
    this.api.postRun({ period: this.period() }).subscribe({
      next: (run) => {
        this.posting.set(false);
        this.confirmOpen.set(false);
        this.toast.success(`Se depreció ${periodLabel(run.period)}: Bs ${money(run.total)}.`);
        this.period.set('');
        this.load();
      },
      error: (err: unknown) => {
        this.posting.set(false);
        this.postError.set(accountingMessage(problemOf(err)));
      },
    });
  }

  protected askPost() {
    this.postError.set(null);
    this.confirmOpen.set(true);
  }

  protected askCancel(id: string) {
    this.cancelTarget.set(this.runById().get(id) ?? null);
    this.cancelReason.set('');
    this.cancelError.set(null);
    this.cancelOpen.set(true);
  }

  protected confirmCancel() {
    const target = this.cancelTarget();
    if (!target || !this.canCancel() || this.cancelling()) return;
    this.cancelling.set(true);
    this.cancelError.set(null);
    this.api.cancelRun(target.id, { reason: this.cancelReason().trim() }).subscribe({
      next: () => {
        this.cancelling.set(false);
        this.cancelOpen.set(false);
        this.toast.success(`Se anuló la depreciación de ${periodLabel(target.period)}.`);
        this.period.set('');
        this.load();
      },
      error: (err: unknown) => {
        this.cancelling.set(false);
        this.cancelError.set(accountingMessage(problemOf(err)));
      },
    });
  }

  protected entryOf(id: string) {
    return this.runById().get(id)?.entry ?? null;
  }

  protected cancellable(id: string): boolean {
    const run = this.runById().get(id);
    return !!run && run.status === 'POSTED' && run.canCancel;
  }
}
