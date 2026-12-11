import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { SupplierListItem, SupplierListQuery, SupplierListResponse } from '@rodasoft/domain';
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
  StatusPillComponent,
  ToastOutletComponent,
  ToastService,
} from '@rodasoft/ui';
import type { RowMenuItem } from '@rodasoft/ui';
import { problemOf } from '../../../core/api-error';
import { saveBlob } from '../../../core/file-download';
import {
  CONDITION_OPTIONS,
  CURRENCY_OPTIONS,
  NIT_STATUS_PILLS,
  ORIGIN_OPTIONS,
  PURCHASING_PAGE_SIZE,
  parseCondition,
  parseCurrency,
  parseOrigin,
  purchasingMessage,
  toSupplierRow,
  toSupplierTotals,
} from '../purchasing-format';
import { type ListFilters, PurchasingListBase } from '../purchasing-list.base';
import { SuppliersApi } from './suppliers-api.service';

/** The columns of the Figma table of CO-01, in its order. */
const COLUMNS: DocTableColumn[] = [
  { key: 'code', label: 'Código', type: 'custom', width: '7rem' },
  { key: 'supplier', label: 'Proveedor', type: 'custom' },
  { key: 'origin', label: 'Origen y moneda', type: 'text', width: '11rem' },
  { key: 'purchases', label: 'Compras', type: 'number', width: '6rem' },
  { key: 'balance', label: 'Saldo por pagar', type: 'number', width: '12rem' },
  { key: 'term', label: 'Condición', type: 'text', width: '11rem' },
  { key: 'actions', label: '', type: 'custom', action: true, align: 'end', width: '3.5rem' },
];

const FILTER_KEYS = ['origin', 'currency', 'condition'] as const;

/** CO-01 · Suppliers: search and filters in the URL, the list with its row menu, the totals per currency and an XLSX export. */
@Component({
  selector: 'rs-suppliers-page',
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
    StatusPillComponent,
    ToastOutletComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './suppliers.page.html',
  styleUrl: './suppliers.page.scss',
})
export class SuppliersPage extends PurchasingListBase<SupplierListItem, SupplierListQuery, SupplierListResponse> {
  private readonly api = inject(SuppliersApi);
  private readonly toast = inject(ToastService);
  private readonly permissions = inject(RS_PERMISSIONS);

  protected readonly breadcrumbs = [{ label: 'Inicio', link: '/' }, { label: 'Compras', link: '/purchasing' }, { label: 'Proveedores' }];
  protected readonly columns = COLUMNS;
  protected readonly originOptions = ORIGIN_OPTIONS;
  protected readonly currencyOptions = CURRENCY_OPTIONS;
  protected readonly conditionOptions = CONDITION_OPTIONS;
  protected readonly nitPills = NIT_STATUS_PILLS;
  protected readonly filterKeys = FILTER_KEYS;
  protected readonly documentNames = ['proveedor', 'proveedores'] as const;
  protected readonly exporting = signal(false);

  protected readonly rows = computed(() => this.items().map(toSupplierRow));
  protected readonly totals = computed(() => toSupplierTotals(this.total(), this.data()?.totals ?? { BOB: '0.00', USD: '0.00' }));

  protected parseFilter(key: string, raw: string | null): string | null {
    if (key === 'origin') return parseOrigin(raw);
    if (key === 'currency') return parseCurrency(raw);
    return parseCondition(raw);
  }

  protected toQuery(filters: ListFilters): SupplierListQuery {
    return {
      q: filters.q || undefined,
      origin: parseOrigin(filters.values['origin']) ?? undefined,
      currency: parseCurrency(filters.values['currency']) ?? undefined,
      condition: filters.values['condition'] ?? undefined,
      page: filters.page,
      pageSize: PURCHASING_PAGE_SIZE,
    };
  }

  protected fetchList(query: SupplierListQuery) {
    return this.api.list(query);
  }

  protected menuFor(item: SupplierListItem): RowMenuItem[] {
    const items: RowMenuItem[] = [{ key: 'view', label: 'Ver proveedor', icon: 'eye' }];
    if (this.permissions().has('purchasing.suppliers.manage')) items.push({ key: 'edit', label: 'Editar', icon: 'edit' });
    if (this.permissions().has('purchasing.orders.create') && item.status === 'ACTIVE') items.push({ key: 'order', label: 'Nueva orden', icon: 'plus' });
    return items;
  }

  protected menuLabel(item: SupplierListItem): string {
    return `Acciones del proveedor ${item.code}`;
  }

  protected onAction(item: SupplierListItem, key: string) {
    if (key === 'view') void this.router.navigate(['/purchasing/suppliers', item.id]);
    if (key === 'edit') void this.router.navigate(['/purchasing/suppliers', item.id, 'edit']);
    if (key === 'order') void this.router.navigate(['/purchasing/orders/new'], { queryParams: { supplierId: item.id } });
  }

  protected openNewSupplier() {
    void this.router.navigate(['/purchasing/suppliers/new']);
  }

  /** "Exportar": the XLSX of the rows that match the filters on screen, not only this page. */
  protected export() {
    if (this.exporting()) return;
    this.exporting.set(true);
    const f = this.filters();
    this.api.export(this.toQuery(f)).subscribe({
      next: (blob) => {
        saveBlob(blob, 'proveedores.xlsx');
        this.exporting.set(false);
      },
      error: (err) => {
        this.exporting.set(false);
        this.toast.danger(purchasingMessage(problemOf(err)));
      },
    });
  }
}
