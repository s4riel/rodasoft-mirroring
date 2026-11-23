import { ChangeDetectionStrategy, Component, computed, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import type { GoodsReceiptDetail } from '@rodasoft/domain';
import {
  ButtonComponent,
  CanDirective,
  DocTableColumn,
  DocTableComponent,
  EmptyStateIllustratedComponent,
  KpiCardComponent,
  NoteComponent,
  PageHeaderComponent,
  SkeletonComponent,
  StatusPillComponent,
  ToastOutletComponent,
} from '@rodasoft/ui';
import { problemOf } from '../../../core/api-error';
import { formatInstantDay, formatMoney, ORDER_STATUS_PILLS, purchasingMessage, RECEIPT_STATUS_PILLS } from '../purchasing-format';
import { GoodsReceiptsApi } from './receipts-api.service';

type LoadState = 'loading' | 'ready' | 'forbidden' | 'error';

const COLUMNS: DocTableColumn[] = [
  { key: 'code', label: 'Código', type: 'code', width: '10rem' },
  { key: 'name', label: 'Producto', type: 'text' },
  { key: 'pending', label: 'Ordenado', type: 'number', width: '8rem' },
  { key: 'received', label: 'Recibido', type: 'number', width: '8rem' },
  { key: 'difference', label: 'Diferencia', type: 'number', width: '8rem' },
  { key: 'cost', label: 'Costo', type: 'number', width: '10rem' },
  { key: 'subtotal', label: 'Subtotal', type: 'number', width: '10rem' },
];

const signed = (value: number): string => (value > 0 ? `+${value}` : value < 0 ? `−${-value}` : '0');

/**
 * CO-12 · Confirmed receipt: what arrived per line against what was pending, the order and its warehouse, the pending adjustment of a
 * shortfall, and the next steps: "Ver kardex" (the movements of the warehouse) and "Registrar factura de compra".
 */
@Component({
  selector: 'rs-receipt-detail-page',
  imports: [
    ButtonComponent,
    CanDirective,
    DocTableComponent,
    EmptyStateIllustratedComponent,
    KpiCardComponent,
    NoteComponent,
    PageHeaderComponent,
    RouterLink,
    SkeletonComponent,
    StatusPillComponent,
    ToastOutletComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './receipt-detail.page.html',
  styleUrl: './receipt-detail.page.scss',
})
export class ReceiptDetailPage {
  private readonly api = inject(GoodsReceiptsApi);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);

  private readonly id = this.route.snapshot.paramMap.get('id') ?? '';

  protected readonly columns = COLUMNS;
  protected readonly formatInstantDay = formatInstantDay;
  protected readonly state = signal<LoadState>('loading');
  protected readonly errorMessage = signal('');
  protected readonly detail = signal<GoodsReceiptDetail | null>(null);

  protected readonly breadcrumbs = computed(() => [
    { label: 'Inicio', link: '/' },
    { label: 'Compras', link: '/purchasing' },
    { label: 'Recepción', link: '/purchasing/receipts' },
    { label: this.detail()?.number ?? 'Recepción' },
  ]);
  protected readonly pill = computed(() => (this.detail() ? RECEIPT_STATUS_PILLS[this.detail()!.status] : null));
  protected readonly orderPill = computed(() => (this.detail() ? ORDER_STATUS_PILLS[this.detail()!.order.status] : null));
  protected readonly totalText = computed(() => (this.detail() ? formatMoney(this.detail()!.total, this.detail()!.currency) : ''));
  protected readonly pieces = computed(() => (this.detail()?.lines ?? []).reduce((sum, line) => sum + line.received, 0));
  protected readonly rows = computed(() =>
    (this.detail()?.lines ?? []).map((line) => ({
      id: line.id,
      label: line.code,
      cells: {
        code: line.code,
        name: line.name,
        pending: line.pending,
        received: line.received,
        difference: signed(line.difference),
        cost: formatMoney(line.unitCost, this.detail()!.currency),
        subtotal: formatMoney(line.subtotal, this.detail()!.currency),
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

  /** The kardex of the first product of the receipt in the warehouse that received it. */
  protected viewKardex() {
    const detail = this.detail();
    if (!detail || detail.lines.length === 0) return;
    void this.router.navigate(['/inventory/kardex'], { queryParams: { productId: detail.lines[0].productId, warehouseId: detail.warehouse.id } });
  }

  protected registerInvoice() {
    void this.router.navigate(['/purchasing/invoices/new'], { queryParams: { receiptId: this.id } });
  }
}
