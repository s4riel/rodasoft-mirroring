import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import {
  ASSET_ACQUISITION_SOURCE_LABELS,
  ASSET_REASON_MAX,
  ASSET_REASON_MIN,
  DISPOSAL_KIND_LABELS,
  DISPOSAL_KINDS,
  type AssetDisposalRequest,
  type DisposalKind,
  type FixedAssetDetail,
  type FixedAssetFormContext,
} from '@rodasoft/domain';
import {
  AccountPickerComponent,
  ButtonComponent,
  CanDirective,
  DocTableColumn,
  DocTableComponent,
  DocTableRow,
  EmptyStateIllustratedComponent,
  FieldComponent,
  InputDirective,
  KpiCardComponent,
  ModalComponent,
  MoneyInputComponent,
  NoteComponent,
  PageHeaderComponent,
  SelectComponent,
  SelectOption,
  SkeletonComponent,
  StatusPillComponent,
  TextareaDirective,
  ToastService,
} from '@rodasoft/ui';
import { problemOf } from '../../../core/api-error';
import { accountingMessage, formatDay, formatInstant, periodLabel, today } from '../accounting-format';
import { FixedAssetsApi } from './fixed-assets-api.service';
import { assetPill, bs, money } from './fixed-assets-format';

type LoadState = 'loading' | 'ready' | 'error' | 'forbidden';

const HISTORY_COLUMNS: DocTableColumn[] = [
  { key: 'period', label: 'Mes' },
  { key: 'amount', label: 'Depreciación (Bs)', type: 'number', width: 'var(--size-filter)' },
  { key: 'accumulatedAfter', label: 'Acumulada (Bs)', type: 'number', width: 'var(--size-filter)' },
  { key: 'bookValueAfter', label: 'Valor en libros (Bs)', type: 'number', width: 'var(--size-filter)' },
];

const SCHEDULE_COLUMNS: DocTableColumn[] = HISTORY_COLUMNS;

/** The card of one fixed asset (HU-CON-29, 30): its data, the depreciation posted, the schedule ahead and the disposal or sale. */
@Component({
  selector: 'rs-fixed-asset-page',
  imports: [
    AccountPickerComponent,
    ButtonComponent,
    CanDirective,
    DocTableComponent,
    EmptyStateIllustratedComponent,
    FieldComponent,
    FormsModule,
    InputDirective,
    KpiCardComponent,
    ModalComponent,
    MoneyInputComponent,
    NoteComponent,
    PageHeaderComponent,
    RouterLink,
    SelectComponent,
    SkeletonComponent,
    StatusPillComponent,
    TextareaDirective,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './fixed-asset.page.html',
  styleUrl: './fixed-assets.scss',
})
export class FixedAssetPage {
  private readonly api = inject(FixedAssetsApi);
  private readonly toast = inject(ToastService);
  private readonly id = inject(ActivatedRoute).snapshot.paramMap.get('id') as string;

  protected readonly skeletonRows = Array.from({ length: 4 }, (_, i) => i);
  protected readonly historyColumns = HISTORY_COLUMNS;
  protected readonly scheduleColumns = SCHEDULE_COLUMNS;
  protected readonly kindOptions: SelectOption<string>[] = DISPOSAL_KINDS.map((value) => ({ value, label: DISPOSAL_KIND_LABELS[value] }));
  protected readonly reasonMin = ASSET_REASON_MIN;
  protected readonly reasonMax = ASSET_REASON_MAX;
  protected readonly maxDate = today();
  protected readonly bs = bs;
  protected readonly formatDay = formatDay;
  protected readonly periodLabel = periodLabel;
  protected readonly sourceLabel = ASSET_ACQUISITION_SOURCE_LABELS;
  protected readonly kindLabel = DISPOSAL_KIND_LABELS;
  protected readonly pill = assetPill;
  protected readonly blockedText = (code: string): string => accountingMessage({ code, message: code });

  protected readonly state = signal<LoadState>('loading');
  protected readonly errorMessage = signal('');
  protected readonly asset = signal<FixedAssetDetail | null>(null);
  protected readonly context = signal<FixedAssetFormContext | null>(null);

  // the disposal dialog
  protected readonly disposeOpen = signal(false);
  protected readonly kind = signal<DisposalKind>('DISPOSAL');
  protected readonly date = signal(today());
  protected readonly reason = signal('');
  protected readonly price = signal<string | null>(null);
  protected readonly counterAccountId = signal<string | null>(null);
  protected readonly saving = signal(false);
  protected readonly disposeError = signal<string | null>(null);

  protected readonly breadcrumbs = computed(() => [{ label: 'Inicio', link: '/' }, { label: 'Contabilidad', link: '/accounting' }, { label: 'Activos fijos', link: '/accounting/assets' }, { label: this.asset()?.number ?? 'Activo' }]);
  protected readonly isSale = computed(() => this.kind() === 'SALE');
  protected readonly accountOptions = computed(() => (this.context()?.accountOptions ?? []).map((a) => ({ id: a.id, code: a.code, name: a.name, postable: true })));
  protected readonly canDispose = computed(() => {
    const reason = this.reason().trim().length;
    if (reason < this.reasonMin || reason > this.reasonMax) return false;
    if (this.isSale() && (this.price() === null || !this.counterAccountId())) return false;
    return !!this.date();
  });
  protected readonly historyRows = computed<DocTableRow[]>(() =>
    (this.asset()?.history ?? []).map((row) => ({
      id: row.runId,
      label: row.period,
      cells: { period: periodLabel(row.period), amount: money(row.amount), accumulatedAfter: money(row.accumulatedAfter), bookValueAfter: money(row.bookValueAfter) },
    })),
  );
  protected readonly scheduleRows = computed<DocTableRow[]>(() =>
    (this.asset()?.schedule ?? []).map((row) => ({
      id: row.period,
      label: row.period,
      cells: { period: periodLabel(row.period), amount: money(row.amount), accumulatedAfter: money(row.accumulatedAfter), bookValueAfter: money(row.bookValueAfter) },
    })),
  );

  constructor() {
    this.load();
  }

  protected load() {
    this.state.set('loading');
    this.api.asset(this.id).subscribe({
      next: (asset) => {
        this.asset.set(asset);
        this.state.set('ready');
      },
      error: (err: unknown) => {
        const problem = problemOf(err);
        this.errorMessage.set(accountingMessage(problem));
        this.state.set(problem.status === 403 ? 'forbidden' : 'error');
      },
    });
  }

  protected openDispose() {
    this.kind.set('DISPOSAL');
    this.date.set(today());
    this.reason.set('');
    this.price.set(null);
    this.counterAccountId.set(null);
    this.disposeError.set(null);
    this.disposeOpen.set(true);
    if (!this.context()) this.api.formContext().subscribe({ next: (context) => this.context.set(context), error: () => undefined });
  }

  protected dispose() {
    if (!this.canDispose() || this.saving()) return;
    const sale = this.isSale();
    const body: AssetDisposalRequest = {
      kind: this.kind(),
      date: this.date(),
      reason: this.reason().trim(),
      price: sale ? this.price() : null,
      counterAccountId: sale ? this.counterAccountId() : null,
    };
    this.saving.set(true);
    this.disposeError.set(null);
    this.api.dispose(this.id, body).subscribe({
      next: (asset) => {
        this.saving.set(false);
        this.disposeOpen.set(false);
        this.asset.set(asset);
        this.toast.success(sale ? `Se vendió el activo ${asset.number}.` : `Se dio de baja el activo ${asset.number}.`);
      },
      error: (err: unknown) => {
        this.saving.set(false);
        this.disposeError.set(accountingMessage(problemOf(err)));
      },
    });
  }

  protected created(iso: string): string {
    return formatInstant(iso);
  }
}
