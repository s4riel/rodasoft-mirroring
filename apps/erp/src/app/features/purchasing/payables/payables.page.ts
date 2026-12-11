import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { PayableRow, PayablesQuery, PayablesResponse } from '@rodasoft/domain';
import {
  ButtonComponent,
  CanDirective,
  DocTableCellDirective,
  DocTableColumn,
  DocTableComponent,
  EmptyStateIllustratedComponent,
  FilterBarProductsComponent,
  IconComponent,
  KpiCardComponent,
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
import { catchError, map, of, type Observable } from 'rxjs';
import { problemOf } from '../../../core/api-error';
import { saveBlob } from '../../../core/file-download';
import {
  CURRENCY_OPTIONS,
  formatMoney,
  parseCurrency,
  parsePayableStatus,
  PAYABLE_STATUS_OPTIONS,
  PURCHASING_PAGE_SIZE,
  purchasingMessage,
  toPayableRow,
  toPayableTotals,
} from '../purchasing-format';
import { type ListFilters, PurchasingListBase } from '../purchasing-list.base';
import { SuppliersApi } from '../suppliers/suppliers-api.service';
import { PayablesApi } from './payables-api.service';

/** The columns of the Figma table of CO-21, in its order. */
const COLUMNS: DocTableColumn[] = [
  { key: 'document', label: 'Documento', type: 'custom', width: '9rem' },
  { key: 'supplier', label: 'Proveedor', type: 'text' },
  { key: 'due', label: 'Vence', type: 'number', width: '9rem' },
  { key: 'days', label: 'Días', type: 'number', width: '9rem' },
  { key: 'balance', label: 'Saldo', type: 'number', width: '13rem' },
  { key: 'status', label: 'Estado', type: 'status', width: '10rem' },
  { key: 'actions', label: '', type: 'custom', action: true, align: 'end', width: '3.5rem' },
];

/** A payable row as the list base wants it: with the `id` of the document (the invoice). */
type PayableItem = PayableRow & { id: string };
type PayableList = Omit<PayablesResponse, 'items'> & { items: PayableItem[] };

const FILTER_KEYS = ['supplierId', 'currency', 'status'] as const;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * CO-21 · Accounts payable: the aging in Bs (four buckets by the age of the document) over a table with due date, days, balance and
 * status "Vigente", "Por vencer" or "Vencida"; search and filters in the URL; the balance per currency; export and "Registrar pago".
 */
@Component({
  selector: 'rs-payables-page',
  imports: [
    ButtonComponent,
    CanDirective,
    DocTableCellDirective,
    DocTableComponent,
    EmptyStateIllustratedComponent,
    FilterBarProductsComponent,
    IconComponent,
    KpiCardComponent,
    PageHeaderComponent,
    PaginationComponent,
    RouterLink,
    RowActionComponent,
    SelectComponent,
    SkeletonComponent,
    ToastOutletComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './payables.page.html',
  styleUrl: './payables.page.scss',
})
export class PayablesPage extends PurchasingListBase<PayableItem, PayablesQuery, PayableList> {
  private readonly api = inject(PayablesApi);
  private readonly suppliersApi = inject(SuppliersApi);
  private readonly permissions = inject(RS_PERMISSIONS);
  private readonly toast = inject(ToastService);

  protected readonly breadcrumbs = [{ label: 'Inicio', link: '/' }, { label: 'Compras', link: '/purchasing' }, { label: 'Cuentas por pagar' }];
  protected readonly columns = COLUMNS;
  protected readonly currencyOptions = CURRENCY_OPTIONS;
  protected readonly statusOptions = PAYABLE_STATUS_OPTIONS;
  protected readonly filterKeys = FILTER_KEYS;
  protected readonly documentNames = ['documento', 'documentos'] as const;
  protected readonly supplierOptions = signal<SelectOption[]>([]);
  protected readonly exporting = signal(false);

  protected readonly rows = computed(() => this.items().map(toPayableRow));
  protected readonly totals = computed(() => toPayableTotals(this.total(), this.data()?.totals ?? { BOB: '0.00', USD: '0.00' }));
  /** The four cards of the aging, in Bs. */
  protected readonly buckets = computed(() => {
    const aging = this.data()?.aging;
    const bs = (amount: string) => formatMoney(amount, 'BOB');
    return [
      { key: '0-30', label: '0–30 días', value: bs(aging?.bucket0to30 ?? '0.00') },
      { key: '31-60', label: '31–60 días', value: bs(aging?.bucket31to60 ?? '0.00') },
      { key: '61-90', label: '61–90 días', value: bs(aging?.bucket61to90 ?? '0.00') },
      { key: '90', label: 'Más de 90 días', value: bs(aging?.over90 ?? '0.00') },
    ];
  });
  protected readonly agingTotal = computed(() => formatMoney(this.data()?.aging.total ?? '0.00', 'BOB'));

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
    return parsePayableStatus(raw);
  }

  protected toQuery(filters: ListFilters): PayablesQuery {
    return {
      q: filters.q || undefined,
      supplierId: filters.values['supplierId'] ?? undefined,
      currency: parseCurrency(filters.values['currency']) ?? undefined,
      status: parsePayableStatus(filters.values['status']) ?? undefined,
      page: filters.page,
      pageSize: PURCHASING_PAGE_SIZE,
    };
  }

  protected fetchList(query: PayablesQuery): Observable<PayableList> {
    // the rows are documents: the invoice id is the row id
    return this.api.list(query).pipe(map((response) => ({ ...response, items: response.items.map((row) => ({ ...row, id: row.invoiceId })) })));
  }

  /** Nothing owed and no document at all: the API says so, not just "no row matches". */
  protected override noDocumentsAtAll(): boolean {
    return this.data()?.empty ?? false;
  }

  protected menuFor(item: PayableRow): RowMenuItem[] {
    const items: RowMenuItem[] = [{ key: 'statement', label: 'Ver estado de cuenta', icon: 'eye' }];
    if (item.status !== 'PAID' && this.permissions().has('purchasing.payments.manage')) items.push({ key: 'pay', label: 'Registrar pago', icon: 'plus' });
    return items;
  }

  protected menuLabel(item: PayableRow): string {
    return `Acciones de la factura ${item.invoiceNumber}`;
  }

  protected onAction(item: PayableRow, key: string) {
    if (key === 'statement') void this.router.navigate(['/purchasing/payables/suppliers', item.supplierId]);
    if (key === 'pay') void this.router.navigate(['/purchasing/payables/payments/new'], { queryParams: { supplierId: item.supplierId, invoiceId: item.invoiceId } });
  }

  protected openNewPayment() {
    void this.router.navigate(['/purchasing/payables/payments/new']);
  }

  /** "Exportar": the XLSX of the rows that match the filters on screen, not only this page. */
  protected export() {
    if (this.exporting()) return;
    this.exporting.set(true);
    this.api.export(this.toQuery(this.filters())).subscribe({
      next: (blob) => {
        saveBlob(blob, 'cuentas-por-pagar.xlsx');
        this.exporting.set(false);
      },
      error: (err: unknown) => {
        this.exporting.set(false);
        this.toast.danger(purchasingMessage(problemOf(err)));
      },
    });
  }
}
