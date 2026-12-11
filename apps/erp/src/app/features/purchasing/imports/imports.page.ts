import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { laPazToday, previousVatPeriod, type ImportFileListItem, type ImportFileListQuery, type ImportFileListResponse } from '@rodasoft/domain';
import {
  ButtonComponent,
  DocTableCellDirective,
  DocTableColumn,
  DocTableComponent,
  EmptyStateIllustratedComponent,
  FilterBarProductsComponent,
  PageHeaderComponent,
  PaginationComponent,
  RowActionComponent,
  SelectComponent,
  SkeletonComponent,
  ToastOutletComponent,
} from '@rodasoft/ui';
import type { RowMenuItem, SelectOption } from '@rodasoft/ui';
import { catchError, of, type Observable } from 'rxjs';
import { IMPORT_STATUS_OPTIONS, parseImportStatus, parsePeriod, periodLabel, PURCHASING_PAGE_SIZE, toImportRow, toImportTotals } from '../purchasing-format';
import { type ListFilters, PurchasingListBase } from '../purchasing-list.base';
import { SuppliersApi } from '../suppliers/suppliers-api.service';
import { ImportsApi } from './imports-api.service';

/** The columns of the Figma table of CO-13, in its order. */
const COLUMNS: DocTableColumn[] = [
  { key: 'number', label: 'Expediente', type: 'custom', width: '9rem' },
  { key: 'order', label: 'Proveedor · Orden', type: 'text' },
  { key: 'date', label: 'Fecha', type: 'number', width: '9rem' },
  { key: 'fob', label: 'FOB', type: 'number', width: '13rem' },
  { key: 'status', label: 'Estado', type: 'status', width: '12rem' },
  { key: 'actions', label: '', type: 'custom', action: true, align: 'end', width: '3.5rem' },
];

const FILTER_KEYS = ['supplierId', 'status', 'period'] as const;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PERIOD_OPTIONS = 12;

type ImportItem = ImportFileListItem;

/**
 * CO-13 · Import files: search by file or order, filters by supplier, status and period in the URL, and the FOB per currency (never
 * converted). A file opens by itself when an order to a foreign supplier is sent, so there is no "new" button.
 */
@Component({
  selector: 'rs-imports-page',
  imports: [
    ButtonComponent,
    DocTableCellDirective,
    DocTableComponent,
    EmptyStateIllustratedComponent,
    FilterBarProductsComponent,
    PageHeaderComponent,
    PaginationComponent,
    RouterLink,
    RowActionComponent,
    SelectComponent,
    SkeletonComponent,
    ToastOutletComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './imports.page.html',
  styleUrl: './imports.page.scss',
})
export class ImportsPage extends PurchasingListBase<ImportItem, ImportFileListQuery, ImportFileListResponse> {
  private readonly api = inject(ImportsApi);
  private readonly suppliersApi = inject(SuppliersApi);

  protected readonly breadcrumbs = [{ label: 'Inicio', link: '/' }, { label: 'Compras', link: '/purchasing' }, { label: 'Importaciones' }];
  protected readonly columns = COLUMNS;
  protected readonly statusOptions = IMPORT_STATUS_OPTIONS;
  protected readonly periodOptions: SelectOption[] = periodOptions();
  protected readonly filterKeys = FILTER_KEYS;
  protected readonly documentNames = ['expediente', 'expedientes'] as const;
  protected readonly supplierOptions = signal<SelectOption[]>([]);

  protected readonly rows = computed(() => this.items().map(toImportRow));
  protected readonly totals = computed(() => toImportTotals(this.total(), this.data()?.totals ?? { BOB: '0.00', USD: '0.00' }));

  constructor() {
    super();
    // the supplier filter lists the suppliers of the company; without permission to see them it just stays empty
    this.suppliersApi
      .list({ pageSize: 100 })
      .pipe(catchError(() => of({ items: [] })))
      .subscribe((result) => this.supplierOptions.set(result.items.filter((supplier) => supplier.origin === 'FOREIGN').map((supplier) => ({ value: supplier.id, label: `${supplier.code} · ${supplier.name}` }))));
  }

  protected parseFilter(key: string, raw: string | null): string | null {
    if (key === 'supplierId') return raw !== null && UUID.test(raw) ? raw : null;
    if (key === 'period') return parsePeriod(raw);
    return parseImportStatus(raw);
  }

  protected toQuery(filters: ListFilters): ImportFileListQuery {
    return {
      q: filters.q || undefined,
      supplierId: filters.values['supplierId'] ?? undefined,
      period: parsePeriod(filters.values['period']) ?? undefined,
      status: parseImportStatus(filters.values['status']) ?? undefined,
      page: filters.page,
      pageSize: PURCHASING_PAGE_SIZE,
    };
  }

  protected fetchList(query: ImportFileListQuery): Observable<ImportFileListResponse> {
    return this.api.list(query);
  }

  /** The first-use empty state is the API's own word: no file at all in the company, not just none that match. */
  protected override noDocumentsAtAll(): boolean {
    return this.data()?.empty ?? false;
  }

  protected menuFor(): RowMenuItem[] {
    return [{ key: 'view', label: 'Ver expediente', icon: 'eye' }];
  }

  protected menuLabel(item: ImportItem): string {
    return `Acciones del expediente ${item.number}`;
  }

  protected onAction(item: ImportItem, key: string) {
    if (key === 'view') void this.router.navigate(['/purchasing/imports', item.id]);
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
