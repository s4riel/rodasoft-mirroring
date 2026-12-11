import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { PurchaseOrderListItem, PurchaseOrderListQuery, PurchaseOrderListResponse } from '@rodasoft/domain';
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
  RS_PERMISSIONS,
  SelectComponent,
  SkeletonComponent,
  ToastOutletComponent,
} from '@rodasoft/ui';
import type { RowMenuItem, SelectOption } from '@rodasoft/ui';
import { catchError, of } from 'rxjs';
import {
  CURRENCY_OPTIONS,
  ORDER_STATUS_OPTIONS,
  parseCurrency,
  parseOrderStatus,
  PURCHASING_PAGE_SIZE,
  toOrderRow,
  toOrderTotals,
} from '../purchasing-format';
import { type ListFilters, PurchasingListBase } from '../purchasing-list.base';
import { SuppliersApi } from '../suppliers/suppliers-api.service';
import { PurchaseOrdersApi } from './orders-api.service';

/** The columns of the Figma table of CO-04, in its order. */
const COLUMNS: DocTableColumn[] = [
  { key: 'number', label: 'N.º', type: 'custom', width: '8rem' },
  { key: 'supplier', label: 'Proveedor', type: 'text' },
  { key: 'date', label: 'Fecha', type: 'number', width: '9rem' },
  { key: 'items', label: 'Ítems', type: 'number', width: '6rem' },
  { key: 'total', label: 'Total', type: 'number', width: '13rem' },
  { key: 'status', label: 'Estado', type: 'status', width: '13rem' },
  { key: 'actions', label: '', type: 'custom', action: true, align: 'end', width: '3.5rem' },
];

const FILTER_KEYS = ['supplierId', 'currency', 'status'] as const;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * CO-04 · Purchase orders and CO-04b · the empty state: search by number or supplier, filters by supplier, currency and status in
 * the URL, the totals per currency (never converted) and the loading, empty, error and no-permission states.
 */
@Component({
  selector: 'rs-purchase-orders-page',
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
    RouterLink,
    RowActionComponent,
    SelectComponent,
    SkeletonComponent,
    ToastOutletComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './orders.page.html',
  styleUrl: './orders.page.scss',
})
export class PurchaseOrdersPage extends PurchasingListBase<PurchaseOrderListItem, PurchaseOrderListQuery, PurchaseOrderListResponse> {
  private readonly api = inject(PurchaseOrdersApi);
  private readonly suppliersApi = inject(SuppliersApi);
  private readonly permissions = inject(RS_PERMISSIONS);

  protected readonly breadcrumbs = [{ label: 'Inicio', link: '/' }, { label: 'Compras', link: '/purchasing' }, { label: 'Órdenes de compra' }];
  protected readonly columns = COLUMNS;
  protected readonly currencyOptions = CURRENCY_OPTIONS;
  protected readonly statusOptions = ORDER_STATUS_OPTIONS;
  protected readonly filterKeys = FILTER_KEYS;
  protected readonly documentNames = ['orden', 'órdenes'] as const;
  protected readonly supplierOptions = signal<SelectOption[]>([]);

  protected readonly rows = computed(() => this.items().map(toOrderRow));
  protected readonly totals = computed(() => toOrderTotals(this.total(), this.data()?.totals ?? { BOB: '0.00', USD: '0.00' }));

  constructor() {
    super();
    // the supplier filter lists the suppliers of the company; without permission to see them it just stays empty
    this.suppliersApi
      .list({ pageSize: 100 })
      .pipe(catchError(() => of({ items: [] })))
      .subscribe((result) => this.supplierOptions.set(result.items.map((supplier) => ({ value: supplier.id, label: `${supplier.code} · ${supplier.name}` }))));
  }

  protected parseFilter(key: string, raw: string | null): string | null {
    if (key === 'supplierId') return raw !== null && UUID.test(raw) ? raw : null;
    if (key === 'currency') return parseCurrency(raw);
    return parseOrderStatus(raw);
  }

  protected toQuery(filters: ListFilters): PurchaseOrderListQuery {
    return {
      q: filters.q || undefined,
      supplierId: filters.values['supplierId'] ?? undefined,
      currency: parseCurrency(filters.values['currency']) ?? undefined,
      status: parseOrderStatus(filters.values['status']) ?? undefined,
      page: filters.page,
      pageSize: PURCHASING_PAGE_SIZE,
    };
  }

  protected fetchList(query: PurchaseOrderListQuery) {
    return this.api.list(query);
  }

  /** The first-use empty state is the API's own word: no order at all in the company, not just none that match. */
  protected override noDocumentsAtAll(): boolean {
    return this.data()?.empty ?? false;
  }

  protected menuFor(item: PurchaseOrderListItem): RowMenuItem[] {
    const items: RowMenuItem[] = [{ key: 'view', label: 'Ver orden', icon: 'eye' }];
    if (item.status === 'DRAFT' && this.permissions().has('purchasing.orders.create')) items.push({ key: 'edit', label: 'Editar borrador', icon: 'edit' });
    return items;
  }

  protected menuLabel(item: PurchaseOrderListItem): string {
    return `Acciones de la orden ${item.number}`;
  }

  protected onAction(item: PurchaseOrderListItem, key: string) {
    if (key === 'view') void this.router.navigate(['/purchasing/orders', item.id]);
    if (key === 'edit') void this.router.navigate(['/purchasing/orders', item.id, 'edit']);
  }

  protected openNewOrder() {
    void this.router.navigate(['/purchasing/orders/new']);
  }
}
