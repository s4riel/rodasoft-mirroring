import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { laPazToday, previousVatPeriod, type PurchaseInvoiceListItem, type PurchaseInvoiceListQuery, type PurchaseInvoiceListResponse } from '@rodasoft/domain';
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
  ToastService,
} from '@rodasoft/ui';
import type { RowMenuItem, SelectOption } from '@rodasoft/ui';
import { catchError, of } from 'rxjs';
import { problemOf } from '../../../core/api-error';
import { saveBlob } from '../../../core/file-download';
import {
  INVOICE_STATUS_OPTIONS,
  parseInvoiceStatus,
  parsePeriod,
  periodLabel,
  PURCHASING_PAGE_SIZE,
  purchasingMessage,
  toInvoiceRow,
  toInvoiceTotals,
} from '../purchasing-format';
import { type ListFilters, PurchasingListBase } from '../purchasing-list.base';
import { SuppliersApi } from '../suppliers/suppliers-api.service';
import { PurchaseInvoicesApi } from './invoices-api.service';

/** The columns of the Figma table of CO-18, in its order. */
const COLUMNS: DocTableColumn[] = [
  { key: 'number', label: 'N.º', type: 'custom', width: '9rem' },
  { key: 'supplier', label: 'Proveedor', type: 'text' },
  { key: 'date', label: 'Fecha', type: 'number', width: '9rem' },
  { key: 'total', label: 'Total', type: 'number', width: '12rem' },
  { key: 'credit', label: 'Crédito fiscal', type: 'number', width: '12rem' },
  { key: 'status', label: 'Estado', type: 'status', width: '10rem' },
  { key: 'actions', label: '', type: 'custom', action: true, align: 'end', width: '3.5rem' },
];

const FILTER_KEYS = ['supplierId', 'period', 'status'] as const;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** How many months the period filter offers, counting the current one. */
const PERIOD_OPTIONS = 12;

/**
 * CO-18 · Purchase invoices: search by number or supplier, filters by supplier, period and status in the URL, the total per currency
 * with how many invoices are observed, an XLSX export and "Registrar factura".
 */
@Component({
  selector: 'rs-purchase-invoices-page',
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
  templateUrl: './invoices.page.html',
  styleUrl: './invoices.page.scss',
})
export class PurchaseInvoicesPage extends PurchasingListBase<PurchaseInvoiceListItem, PurchaseInvoiceListQuery, PurchaseInvoiceListResponse> {
  private readonly api = inject(PurchaseInvoicesApi);
  private readonly suppliersApi = inject(SuppliersApi);
  private readonly permissions = inject(RS_PERMISSIONS);
  private readonly toast = inject(ToastService);

  protected readonly breadcrumbs = [{ label: 'Inicio', link: '/' }, { label: 'Compras', link: '/purchasing' }, { label: 'Facturas de compra' }];
  protected readonly columns = COLUMNS;
  protected readonly statusOptions = INVOICE_STATUS_OPTIONS;
  protected readonly periodOptions: SelectOption[] = periodOptions();
  protected readonly filterKeys = FILTER_KEYS;
  protected readonly documentNames = ['factura', 'facturas'] as const;
  protected readonly supplierOptions = signal<SelectOption[]>([]);
  protected readonly exporting = signal(false);

  protected readonly rows = computed(() => this.items().map(toInvoiceRow));
  protected readonly totals = computed(() => toInvoiceTotals(this.total(), this.data()?.totals ?? { BOB: '0.00', USD: '0.00' }, this.data()?.observedCount ?? 0));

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
    if (key === 'period') return parsePeriod(raw);
    return parseInvoiceStatus(raw);
  }

  protected toQuery(filters: ListFilters): PurchaseInvoiceListQuery {
    return {
      q: filters.q || undefined,
      supplierId: filters.values['supplierId'] ?? undefined,
      period: parsePeriod(filters.values['period']) ?? undefined,
      status: parseInvoiceStatus(filters.values['status']) ?? undefined,
      page: filters.page,
      pageSize: PURCHASING_PAGE_SIZE,
    };
  }

  protected fetchList(query: PurchaseInvoiceListQuery) {
    return this.api.list(query);
  }

  /** The first-use empty state is the API's own word: no invoice at all in the company, not just none that match. */
  protected override noDocumentsAtAll(): boolean {
    return this.data()?.empty ?? false;
  }

  protected menuFor(item: PurchaseInvoiceListItem): RowMenuItem[] {
    const items: RowMenuItem[] = [{ key: 'view', label: 'Ver factura', icon: 'eye' }];
    if (item.status === 'DRAFT' && this.permissions().has('purchasing.invoices.record')) items.push({ key: 'edit', label: 'Editar borrador', icon: 'edit' });
    return items;
  }

  protected menuLabel(item: PurchaseInvoiceListItem): string {
    return `Acciones de la factura ${item.invoiceNumber}`;
  }

  protected onAction(item: PurchaseInvoiceListItem, key: string) {
    if (key === 'view') void this.router.navigate(['/purchasing/invoices', item.id]);
    if (key === 'edit') void this.router.navigate(['/purchasing/invoices', item.id, 'edit']);
  }

  protected openNewInvoice() {
    void this.router.navigate(['/purchasing/invoices/new']);
  }

  /** "Exportar": the XLSX of the rows that match the filters on screen, not only this page. */
  protected export() {
    if (this.exporting()) return;
    this.exporting.set(true);
    this.api.export(this.toQuery(this.filters())).subscribe({
      next: (blob) => {
        saveBlob(blob, 'facturas-de-compra.xlsx');
        this.exporting.set(false);
      },
      error: (err: unknown) => {
        this.exporting.set(false);
        this.toast.danger(purchasingMessage(problemOf(err)));
      },
    });
  }
}

/** The current La Paz month and the eleven before it, newest first. */
function periodOptions(): SelectOption[] {
  const options: SelectOption[] = [];
  let period = laPazToday(new Date()).slice(0, 7);
  for (let i = 0; i < PERIOD_OPTIONS; i += 1) {
    options.push({ value: period, label: periodLabel(period) });
    period = previousVatPeriod(period);
  }
  return options;
}
