import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { formatCurrencyTotals, type SupplierDetail, type SupplierDocumentItem } from '@rodasoft/domain';
import {
  ButtonComponent,
  CanDirective,
  DataFieldComponent,
  DocTableCellDirective,
  DocTableColumn,
  DocTableComponent,
  EmptyStateIllustratedComponent,
  FileDropzoneComponent,
  FileItemComponent,
  IconComponent,
  KpiCardComponent,
  ModalComponent,
  NoteComponent,
  PageHeaderComponent,
  SkeletonComponent,
  StatusPillComponent,
  TabComponent,
  TabsComponent,
  ToastOutletComponent,
  ToastService,
} from '@rodasoft/ui';
import { problemOf } from '../../../core/api-error';
import { saveBlob } from '../../../core/file-download';
import {
  CURRENCY_LABELS,
  formatDay,
  formatFileSize,
  formatInstantDay,
  formatMoney,
  formatSupplierBalance,
  NIT_STATUS_PILLS,
  ORDER_STATUS_PILLS,
  PAYMENT_METHOD_LABELS,
  PAYMENT_STATUS_PILLS,
  ORIGIN_LABELS,
  purchasingMessage,
  SUPPLIER_STATUS_PILLS,
} from '../purchasing-format';
import { SuppliersApi } from './suppliers-api.service';

type LoadState = 'loading' | 'ready' | 'forbidden' | 'error';
type DetailTab = 'data' | 'orders' | 'payments';

const PAYMENT_COLUMNS: DocTableColumn[] = [
  { key: 'number', label: 'N.º', type: 'custom', width: '9rem' },
  { key: 'date', label: 'Fecha', type: 'number', width: '10rem' },
  { key: 'method', label: 'Método', type: 'text' },
  { key: 'total', label: 'Monto', type: 'number', width: '12rem' },
  { key: 'status', label: 'Estado', type: 'status', width: '14rem' },
];

const ORDER_COLUMNS: DocTableColumn[] = [
  { key: 'number', label: 'N.º', type: 'custom', width: '9rem' },
  { key: 'date', label: 'Fecha', type: 'number', width: '10rem' },
  { key: 'total', label: 'Total', type: 'number', width: '12rem' },
  { key: 'status', label: 'Estado', type: 'status', width: '14rem' },
];

/**
 * CO-02 · Supplier file: header with its status, code, origin and currency; the indicators of the year; tax data and terms; the
 * payable balance; the documents; and who created and edited it. The tabs follow the design: "Datos", "Órdenes y facturas"
 * (the orders until the purchase invoices exist) and "Pagos" (the last payments made or scheduled).
 */
@Component({
  selector: 'rs-supplier-detail-page',
  imports: [
    ButtonComponent,
    CanDirective,
    DataFieldComponent,
    DocTableCellDirective,
    DocTableComponent,
    EmptyStateIllustratedComponent,
    FileDropzoneComponent,
    FileItemComponent,
    IconComponent,
    KpiCardComponent,
    ModalComponent,
    NoteComponent,
    PageHeaderComponent,
    RouterLink,
    SkeletonComponent,
    StatusPillComponent,
    TabComponent,
    TabsComponent,
    ToastOutletComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './supplier-detail.page.html',
  styleUrl: './supplier-detail.page.scss',
})
export class SupplierDetailPage {
  private readonly api = inject(SuppliersApi);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly toast = inject(ToastService);

  private readonly id = this.route.snapshot.paramMap.get('id') ?? '';

  protected readonly orderColumns = ORDER_COLUMNS;
  protected readonly state = signal<LoadState>('loading');
  protected readonly errorMessage = signal('');
  protected readonly detail = signal<SupplierDetail | null>(null);
  protected readonly tab = signal<DetailTab>('data');
  protected readonly busy = signal(false);
  protected readonly uploading = signal(false);
  protected readonly deleteOpen = signal(false);

  protected readonly formatDay = formatDay;
  protected readonly formatInstantDay = formatInstantDay;
  protected readonly formatFileSize = formatFileSize;

  protected readonly breadcrumbs = computed(() => [
    { label: 'Inicio', link: '/' },
    { label: 'Compras', link: '/purchasing' },
    { label: 'Proveedores', link: '/purchasing/suppliers' },
    { label: this.detail()?.name ?? 'Proveedor' },
  ]);
  protected readonly statusPill = computed(() => (this.detail() ? SUPPLIER_STATUS_PILLS[this.detail()!.status] : null));
  protected readonly nitPill = computed(() => (this.detail() ? NIT_STATUS_PILLS[this.detail()!.nitStatus] : null));
  protected readonly originLabel = computed(() => (this.detail() ? `${ORIGIN_LABELS[this.detail()!.origin]} · ${CURRENCY_LABELS[this.detail()!.currency]}` : ''));
  protected readonly purchasesYear = computed(() => (this.detail() ? formatCurrencyTotals(this.detail()!.kpis.purchasesYear) : ''));
  protected readonly balanceText = computed(() => (this.detail() ? formatSupplierBalance(this.detail()!.kpis.balance, this.detail()!.currency, this.detail()!.kpis.otherBalance) : ''));
  protected readonly lastPurchaseText = computed(() => {
    const last = this.detail()?.kpis.lastPurchase;
    return last ? `${last.number} · ${formatMoney(last.total, last.currency)}` : 'Sin compras';
  });
  protected readonly paymentColumns = PAYMENT_COLUMNS;
  protected readonly paymentRows = computed(() =>
    (this.detail()?.recentPayments ?? []).map((payment) => ({
      id: payment.id,
      label: payment.number,
      cells: { number: payment.number, date: formatDay(payment.date), method: PAYMENT_METHOD_LABELS[payment.method], total: formatMoney(payment.total, payment.currency), status: PAYMENT_STATUS_PILLS[payment.status] },
    })),
  );
  protected readonly orderRows = computed(() =>
    (this.detail()?.recentOrders ?? []).map((order) => ({
      id: order.id,
      label: order.number,
      cells: { number: order.number, date: formatInstantDay(order.createdAt), total: formatMoney(order.total, order.currency), status: ORDER_STATUS_PILLS[order.status] },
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

  protected setTab(value: string | undefined) {
    this.tab.set(value === 'orders' || value === 'payments' ? value : 'data');
  }

  protected formatMoney = formatMoney;

  protected edit() {
    void this.router.navigate(['/purchasing/suppliers', this.id, 'edit']);
  }

  protected newOrder() {
    void this.router.navigate(['/purchasing/orders/new'], { queryParams: { supplierId: this.id } });
  }

  protected toggleStatus() {
    const current = this.detail();
    if (!current || this.busy()) return;
    this.run(current.status === 'ACTIVE' ? this.api.deactivate(this.id) : this.api.reactivate(this.id), current.status === 'ACTIVE' ? 'Proveedor desactivado' : 'Proveedor reactivado');
  }

  protected verifyNit() {
    if (this.busy()) return;
    this.run(this.api.verifyNit(this.id), 'NIT verificado de nuevo');
  }

  private run(call: ReturnType<SuppliersApi['detail']>, success: string) {
    this.busy.set(true);
    call.subscribe({
      next: (detail) => {
        this.detail.set(detail);
        this.busy.set(false);
        this.toast.success(success);
      },
      error: (err) => {
        this.busy.set(false);
        this.toast.danger(purchasingMessage(problemOf(err)));
      },
    });
  }

  protected confirmDelete() {
    if (this.busy()) return;
    this.busy.set(true);
    this.api.remove(this.id).subscribe({
      next: () => {
        this.toast.success('Proveedor eliminado');
        void this.router.navigate(['/purchasing/suppliers']);
      },
      error: (err) => {
        this.busy.set(false);
        this.deleteOpen.set(false);
        this.toast.danger(purchasingMessage(problemOf(err)));
      },
    });
  }

  // --- documents ---

  protected upload(files: File[]) {
    const file = files[0];
    if (!file || this.uploading()) return;
    this.uploading.set(true);
    this.api.uploadDocument(this.id, file, 'CONTRACT').subscribe({
      next: (document) => {
        this.detail.update((current) => (current ? { ...current, documents: [document, ...current.documents] } : current));
        this.uploading.set(false);
        this.toast.success('Documento adjuntado');
      },
      error: (err) => {
        this.uploading.set(false);
        this.toast.danger(purchasingMessage(problemOf(err)));
      },
    });
  }

  protected download(document: SupplierDocumentItem) {
    this.api.downloadDocument(this.id, document.id).subscribe({
      next: (blob) => saveBlob(blob, document.name),
      error: (err) => this.toast.danger(purchasingMessage(problemOf(err))),
    });
  }

  protected removeDocument(document: SupplierDocumentItem) {
    this.api.removeDocument(this.id, document.id).subscribe({
      next: () => {
        this.detail.update((current) => (current ? { ...current, documents: current.documents.filter((item) => item.id !== document.id) } : current));
        this.toast.success('Documento quitado');
      },
      error: (err) => this.toast.danger(purchasingMessage(problemOf(err))),
    });
  }
}
