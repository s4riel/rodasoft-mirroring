import { ChangeDetectionStrategy, Component, computed, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import type { ImportFileDetail } from '@rodasoft/domain';
import {
  ButtonComponent,
  CanDirective,
  DocTableColumn,
  DocTableComponent,
  EmptyStateIllustratedComponent,
  KpiCardComponent,
  ModalComponent,
  NoteComponent,
  PageHeaderComponent,
  SkeletonComponent,
  StatusPillComponent,
  StatusTimelineComponent,
  ToastOutletComponent,
  ToastService,
} from '@rodasoft/ui';
import { problemOf } from '../../../core/api-error';
import {
  formatDay,
  formatMoney,
  IMPORT_COST_STATUS_LABELS,
  IMPORT_COST_TYPE_LABELS,
  IMPORT_STATUS_PILLS,
  percentText,
  purchasingMessage,
  toImportTimelineSteps,
} from '../purchasing-format';
import { ImportsApi } from './imports-api.service';

type LoadState = 'loading' | 'ready' | 'forbidden' | 'error';

const COLUMNS: DocTableColumn[] = [
  { key: 'code', label: 'Código', type: 'code', width: '10rem' },
  { key: 'name', label: 'Producto', type: 'text' },
  { key: 'quantity', label: 'Cantidad', type: 'number', width: '7rem' },
  { key: 'fobUnit', label: 'FOB unitario', type: 'number', width: '11rem' },
  { key: 'fobTotal', label: 'FOB total', type: 'number', width: '11rem' },
  { key: 'received', label: 'Recibido', type: 'number', width: '7rem' },
  { key: 'state', label: 'Estado', type: 'status', width: '10rem' },
];

/**
 * CO-14 · Import file: the timeline (Orden enviada → Embarcado → En aduana (DUI pendiente) → Recibido → Cerrado), the indicators (FOB,
 * supplier and currency, rate, cost status), the products with their received pieces, and the actions the status allows: mark shipped
 * or in customs, "Registrar costos", "Imprimir" and "Cancelar expediente" (only while nothing was received).
 */
@Component({
  selector: 'rs-import-detail-page',
  imports: [
    ButtonComponent,
    CanDirective,
    DocTableComponent,
    EmptyStateIllustratedComponent,
    KpiCardComponent,
    ModalComponent,
    NoteComponent,
    PageHeaderComponent,
    RouterLink,
    SkeletonComponent,
    StatusPillComponent,
    StatusTimelineComponent,
    ToastOutletComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './import-detail.page.html',
  styleUrl: './import-detail.page.scss',
})
export class ImportDetailPage {
  private readonly api = inject(ImportsApi);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly toast = inject(ToastService);
  private readonly destroyRef = inject(DestroyRef);

  private readonly id = this.route.snapshot.paramMap.get('id') ?? '';

  protected readonly columns = COLUMNS;
  protected readonly formatDay = formatDay;
  protected readonly costTypes = IMPORT_COST_TYPE_LABELS;
  protected readonly state = signal<LoadState>('loading');
  protected readonly errorMessage = signal('');
  protected readonly detail = signal<ImportFileDetail | null>(null);
  protected readonly busy = signal(false);
  protected readonly cancelOpen = signal(false);

  protected readonly breadcrumbs = computed(() => [
    { label: 'Inicio', link: '/' },
    { label: 'Compras', link: '/purchasing' },
    { label: 'Importaciones', link: '/purchasing/imports' },
    { label: this.detail()?.number ?? 'Expediente' },
  ]);
  protected readonly pill = computed(() => (this.detail() ? IMPORT_STATUS_PILLS[this.detail()!.status] : null));
  protected readonly timeline = computed(() => (this.detail() ? toImportTimelineSteps(this.detail()!.timeline) : []));
  protected readonly fobText = computed(() => (this.detail() ? formatMoney(this.detail()!.fobTotal, this.detail()!.currency) : ''));
  protected readonly costStatusText = computed(() => (this.detail() ? IMPORT_COST_STATUS_LABELS[this.detail()!.costStatus] : ''));
  protected readonly expensesText = computed(() => (this.detail() ? formatMoney(this.detail()!.summary.expensesBob, 'BOB') : ''));
  protected readonly overFobText = computed(() => (this.detail() ? percentText(this.detail()!.summary.expensesOverFob) : ''));
  protected readonly rows = computed(() =>
    (this.detail()?.items ?? []).map((item) => ({
      id: item.id,
      label: item.code,
      cells: {
        code: item.code,
        name: item.name,
        quantity: item.quantity,
        fobUnit: formatMoney(item.fobUnit, this.detail()!.currency),
        fobTotal: formatMoney(item.fobTotal, this.detail()!.currency),
        received: item.received,
        state: item.state === 'RECEIVED' ? { label: 'Recibido', status: 'success' as const, icon: 'check' as const } : { label: 'En aduana', status: 'warning' as const },
      },
    })),
  );

  constructor() {
    this.load();
  }

  protected load() {
    this.state.set('loading');
    this.api
      .detail(this.id)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (detail) => {
          this.detail.set(detail);
          this.state.set('ready');
        },
        error: (err: unknown) => {
          const problem = problemOf(err);
          this.errorMessage.set(purchasingMessage(problem));
          this.state.set(problem.status === 403 ? 'forbidden' : 'error');
        },
      });
  }

  protected shipped() {
    this.run((current) => this.api.ship(this.id, current.updatedAt), (file) => `Expediente ${file.number} embarcado`);
  }

  protected arrived() {
    this.run((current) => this.api.arrive(this.id, current.updatedAt), (file) => `Expediente ${file.number} en aduana`);
  }

  protected confirmCancel() {
    this.run((current) => this.api.cancel(this.id, current.updatedAt), (file) => `Expediente ${file.number} cancelado`);
  }

  protected openCosts() {
    void this.router.navigate(['/purchasing/imports', this.id, 'costs']);
  }

  protected openApportionment() {
    void this.router.navigate(['/purchasing/imports', this.id, 'apportionment']);
  }

  /** Opens the printed copy in its own tab, outside the shell. */
  protected print() {
    window.open(this.router.serializeUrl(this.router.createUrlTree(['/purchasing/imports', this.id, 'print'])), '_blank', 'noopener');
  }

  private run(call: (current: ImportFileDetail) => ReturnType<ImportsApi['detail']>, success: (file: ImportFileDetail) => string) {
    const current = this.detail();
    if (!current || this.busy()) return;
    this.busy.set(true);
    call(current)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (file) => {
          this.detail.set(file);
          this.busy.set(false);
          this.cancelOpen.set(false);
          this.toast.success(success(file));
        },
        error: (err: unknown) => {
          this.busy.set(false);
          this.cancelOpen.set(false);
          this.toast.danger(purchasingMessage(problemOf(err)));
          // someone else moved the file: show what it is now
          this.load();
        },
      });
  }
}
