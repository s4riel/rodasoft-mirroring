import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { GoodsReceiptListItem, GoodsReceiptListQuery, GoodsReceiptListResponse } from '@rodasoft/domain';
import {
  ButtonComponent,
  CanDirective,
  DocTableCellDirective,
  DocTableColumn,
  DocTableComponent,
  EmptyStateIllustratedComponent,
  FilterBarProductsComponent,
  IconComponent,
  PageHeaderComponent,
  PaginationComponent,
  RowActionComponent,
  SelectComponent,
  SkeletonComponent,
  ToastOutletComponent,
} from '@rodasoft/ui';
import type { RowMenuItem, SelectOption } from '@rodasoft/ui';
import { catchError, of } from 'rxjs';
import { PurchaseOrdersApi } from '../orders/orders-api.service';
import { parseReceiptStatus, PURCHASING_PAGE_SIZE, RECEIPT_STATUS_OPTIONS, toReceiptRow, toReceiptTotals } from '../purchasing-format';
import { type ListFilters, PurchasingListBase } from '../purchasing-list.base';
import { SuppliersApi } from '../suppliers/suppliers-api.service';
import { ReceiptOrderPickerDialog } from './receipt-order-picker.dialog';
import { GoodsReceiptsApi } from './receipts-api.service';

/** The columns of the Figma table of CO-09, in its order. */
const COLUMNS: DocTableColumn[] = [
  { key: 'number', label: 'N.º', type: 'custom', width: '8rem' },
  { key: 'supplier', label: 'Proveedor · Orden', type: 'text' },
  { key: 'date', label: 'Fecha', type: 'number', width: '9rem' },
  { key: 'items', label: 'Ítems', type: 'number', width: '6rem' },
  { key: 'value', label: 'Valor', type: 'number', width: '13rem' },
  { key: 'status', label: 'Estado', type: 'status', width: '10rem' },
  { key: 'actions', label: '', type: 'custom', action: true, align: 'end', width: '3.5rem' },
];

const FILTER_KEYS = ['supplierId', 'branchId', 'status'] as const;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * CO-09 · Receipts: search by number, supplier or order, filters by supplier, branch and status in the URL, the value per currency
 * (never converted), and "Nueva recepción", which asks for the order that arrived.
 */
@Component({
  selector: 'rs-receipts-page',
  imports: [
    ButtonComponent,
    CanDirective,
    DocTableCellDirective,
    DocTableComponent,
    EmptyStateIllustratedComponent,
    FilterBarProductsComponent,
    IconComponent,
    PageHeaderComponent,
    PaginationComponent,
    ReceiptOrderPickerDialog,
    RouterLink,
    RowActionComponent,
    SelectComponent,
    SkeletonComponent,
    ToastOutletComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './receipts.page.html',
  styleUrl: './receipts.page.scss',
})
export class ReceiptsPage extends PurchasingListBase<GoodsReceiptListItem, GoodsReceiptListQuery, GoodsReceiptListResponse> {
  private readonly api = inject(GoodsReceiptsApi);
  private readonly suppliersApi = inject(SuppliersApi);
  private readonly ordersApi = inject(PurchaseOrdersApi);

  protected readonly breadcrumbs = [{ label: 'Inicio', link: '/' }, { label: 'Compras', link: '/purchasing' }, { label: 'Recepción' }];
  protected readonly columns = COLUMNS;
  protected readonly statusOptions = RECEIPT_STATUS_OPTIONS;
  protected readonly filterKeys = FILTER_KEYS;
  protected readonly documentNames = ['recepción', 'recepciones'] as const;
  protected readonly supplierOptions = signal<SelectOption[]>([]);
  protected readonly branchOptions = signal<SelectOption[]>([]);
  protected readonly pickerOpen = signal(false);

  protected readonly rows = computed(() => this.items().map(toReceiptRow));
  protected readonly totals = computed(() => toReceiptTotals(this.total(), this.data()?.totals ?? { BOB: '0.00', USD: '0.00' }));

  constructor() {
    super();
    // the filters list the suppliers and branches of the company; without permission to see them they just stay empty
    this.suppliersApi
      .list({ pageSize: 100 })
      .pipe(catchError(() => of({ items: [] })))
      .subscribe((result) => this.supplierOptions.set(result.items.map((supplier) => ({ value: supplier.id, label: `${supplier.code} · ${supplier.name}` }))));
    this.ordersApi
      .context()
      .pipe(catchError(() => of({ branches: [] })))
      .subscribe((context) => this.branchOptions.set(context.branches.map((branch) => ({ value: branch.id, label: branch.name }))));
  }

  protected parseFilter(key: string, raw: string | null): string | null {
    if (key === 'supplierId' || key === 'branchId') return raw !== null && UUID.test(raw) ? raw : null;
    return parseReceiptStatus(raw);
  }

  protected toQuery(filters: ListFilters): GoodsReceiptListQuery {
    return {
      q: filters.q || undefined,
      supplierId: filters.values['supplierId'] ?? undefined,
      branchId: filters.values['branchId'] ?? undefined,
      status: parseReceiptStatus(filters.values['status']) ?? undefined,
      page: filters.page,
      pageSize: PURCHASING_PAGE_SIZE,
    };
  }

  protected fetchList(query: GoodsReceiptListQuery) {
    return this.api.list(query);
  }

  /** The first-use empty state is the API's own word: no receipt at all in the company, not just none that match. */
  protected override noDocumentsAtAll(): boolean {
    return this.data()?.empty ?? false;
  }

  protected menuFor(): RowMenuItem[] {
    return [{ key: 'view', label: 'Ver recepción', icon: 'eye' }];
  }

  protected menuLabel(item: GoodsReceiptListItem): string {
    return `Acciones de la recepción ${item.number}`;
  }

  protected onAction(item: GoodsReceiptListItem, key: string) {
    if (key === 'view') void this.router.navigate(['/purchasing/receipts', item.id]);
  }

  /** The picker hands over the order: the form starts from it. */
  protected startReceipt(orderId: string) {
    void this.router.navigate(['/purchasing/receipts/new'], { queryParams: { orderId } });
  }
}
