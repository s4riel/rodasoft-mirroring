import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import type { PurchaseOrderDetail } from '@rodasoft/domain';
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
  approvalLabel,
  CURRENCY_LABELS,
  formatDay,
  formatInstantDay,
  formatMoney,
  ORDER_STATUS_PILLS,
  purchasingMessage,
  sendSummary,
  toTimelineSteps,
} from '../purchasing-format';
import { OrderDecisionDialog, type OrderDecisionResult } from './order-decision.dialog';
import { OrderSendDialog, type OrderSendResult } from './order-send.dialog';
import { PurchaseOrdersApi } from './orders-api.service';

type LoadState = 'loading' | 'ready' | 'forbidden' | 'error';

const COLUMNS: DocTableColumn[] = [
  { key: 'code', label: 'Código', type: 'code', width: '10rem' },
  { key: 'name', label: 'Producto', type: 'text' },
  { key: 'quantity', label: 'Cantidad', type: 'number', width: '7rem' },
  { key: 'cost', label: 'Costo', type: 'number', width: '9rem' },
  { key: 'subtotal', label: 'Subtotal', type: 'number', width: '10rem' },
  { key: 'stock', label: 'Stock actual', type: 'number', width: '8rem' },
  { key: 'flag', label: 'Nivel', type: 'status', width: '9rem' },
];

/**
 * CO-06 · Purchase order: the timeline from the draft to the reception with its dates, the indicators (total, supplier and currency,
 * term, approval), the lines with the stock of the receiving warehouse and "Normal" or "Bajo mínimo", printing, and the actions that
 * the status and the permission of the user allow. Approving, observing and rejecting are HU-COM-11.
 */
@Component({
  selector: 'rs-purchase-order-detail-page',
  imports: [
    ButtonComponent,
    CanDirective,
    DocTableComponent,
    EmptyStateIllustratedComponent,
    KpiCardComponent,
    ModalComponent,
    NoteComponent,
    OrderDecisionDialog,
    OrderSendDialog,
    PageHeaderComponent,
    RouterLink,
    SkeletonComponent,
    StatusPillComponent,
    StatusTimelineComponent,
    ToastOutletComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './order-detail.page.html',
  styleUrl: './order-detail.page.scss',
})
export class PurchaseOrderDetailPage {
  private readonly api = inject(PurchaseOrdersApi);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly toast = inject(ToastService);

  private readonly id = this.route.snapshot.paramMap.get('id') ?? '';

  protected readonly columns = COLUMNS;
  protected readonly state = signal<LoadState>('loading');
  protected readonly errorMessage = signal('');
  protected readonly detail = signal<PurchaseOrderDetail | null>(null);
  protected readonly busy = signal(false);
  protected readonly cancelOpen = signal(false);
  protected readonly decideOpen = signal(false);
  protected readonly sendOpen = signal(false);

  protected readonly formatDay = formatDay;
  protected readonly formatInstantDay = formatInstantDay;
  protected readonly formatMoney = formatMoney;

  protected readonly breadcrumbs = computed(() => [
    { label: 'Inicio', link: '/' },
    { label: 'Compras', link: '/purchasing' },
    { label: 'Órdenes de compra', link: '/purchasing/orders' },
    { label: this.detail()?.number ?? 'Orden' },
  ]);
  protected readonly pill = computed(() => (this.detail() ? ORDER_STATUS_PILLS[this.detail()!.status] : null));
  protected readonly timeline = computed(() => (this.detail() ? toTimelineSteps(this.detail()!.timeline) : []));
  protected readonly sentText = computed(() => {
    const d = this.detail();
    return d?.sendVia ? sendSummary(d.sendVia, d.sentToEmail) : '';
  });
  protected readonly approvalText = computed(() => (this.detail() ? approvalLabel(this.detail()!) : ''));
  protected readonly totalText = computed(() => (this.detail() ? formatMoney(this.detail()!.total, this.detail()!.currency) : ''));
  protected readonly currencyText = computed(() => (this.detail() ? CURRENCY_LABELS[this.detail()!.currency] : ''));
  protected readonly rows = computed(() =>
    (this.detail()?.lines ?? []).map((line) => ({
      id: line.id,
      label: line.code,
      cells: {
        code: line.code,
        name: line.name,
        quantity: line.quantity,
        cost: formatMoney(line.unitCost, this.detail()!.currency),
        subtotal: formatMoney(line.subtotal, this.detail()!.currency),
        stock: line.stock,
        flag: line.stockFlag === 'BELOW_MINIMUM' ? { label: 'Bajo mínimo', status: 'warning' as const, icon: 'alert' as const } : { label: 'Normal', status: 'success' as const },
      },
    })),
  );

  constructor() {
    this.load();
  }

  protected load() {
    this.state.set('loading');
    this.api.detail(this.id).subscribe({
      next: (detail) => {
        this.detail.set(detail);
        this.state.set('ready');
      },
      error: (err) => {
        const problem = problemOf(err);
        this.errorMessage.set(purchasingMessage(problem));
        this.state.set(problem.status === 403 ? 'forbidden' : 'error');
      },
    });
  }

  protected edit() {
    void this.router.navigate(['/purchasing/orders', this.id, 'edit']);
  }

  /** Opens the printed copy in its own tab, outside the shell. */
  protected print() {
    window.open(this.router.serializeUrl(this.router.createUrlTree(['/purchasing/orders', this.id, 'print'])), '_blank', 'noopener');
  }

  protected submit() {
    const current = this.detail();
    if (!current || this.busy()) return;
    this.run(this.api.submit(this.id, current.updatedAt), (order) => (order.status === 'APPROVED' ? `Orden ${order.number} aprobada` : `Orden ${order.number} enviada a aprobación`));
  }

  protected onDecided(result: OrderDecisionResult) {
    this.detail.set(result.order);
    const messages = {
      APPROVE: `Orden ${result.order.number} aprobada`,
      QUERY: `Orden ${result.order.number} observada: volvió a borrador`,
      REJECT: `Orden ${result.order.number} rechazada`,
    } as const;
    this.toast.success(messages[result.decision]);
  }

  protected onSent(result: OrderSendResult) {
    this.detail.set(result.order);
    this.toast.success(`Orden ${result.order.number} enviada al proveedor`);
    // printing opens the printed copy in its own tab
    if (result.via === 'PRINT' || result.via === 'BOTH') this.print();
  }

  protected confirmCancel() {
    const current = this.detail();
    if (!current || this.busy()) return;
    this.run(this.api.cancel(this.id, current.updatedAt), (order) => `Orden ${order.number} anulada`);
  }

  private run(call: ReturnType<PurchaseOrdersApi['detail']>, success: (order: PurchaseOrderDetail) => string) {
    this.busy.set(true);
    call.subscribe({
      next: (order) => {
        this.detail.set(order);
        this.busy.set(false);
        this.cancelOpen.set(false);
        this.toast.success(success(order));
      },
      error: (err) => {
        this.busy.set(false);
        this.cancelOpen.set(false);
        this.toast.danger(purchasingMessage(problemOf(err)));
        // someone else moved the order: show what it is now
        this.load();
      },
    });
  }
}
