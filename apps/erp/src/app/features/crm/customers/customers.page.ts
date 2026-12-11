import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { CrmCustomerListItem, CrmCustomerListQuery, CrmCustomerListResponse, CrmOptions } from '@rodasoft/domain';
import {
  ButtonComponent,
  CanDirective,
  DocTableCellDirective,
  DocTableColumn,
  DocTableComponent,
  DocTableRow,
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
import type { RowMenuItem, SelectOption } from '@rodasoft/ui';
import { problemOf } from '../../../core/api-error';
import { saveBlob } from '../../../core/file-download';
import { CrmApi } from '../crm-api.service';
import { CRM_PAGE_SIZE, crmMessage, CREDIT_STATUS_PILLS, discountText, formatBs, parseTerm, termOptions, termText } from '../crm-format';
import { CrmListBase, type ListFilters } from '../crm-list.base';
import { ImportCustomersDialog } from './import-customers.dialog';

/** The columns of the Figma table of CR-01, in its order. */
const COLUMNS: DocTableColumn[] = [
  { key: 'code', label: 'Código', type: 'custom', width: '7rem' },
  { key: 'customer', label: 'Cliente', type: 'custom' },
  { key: 'sector', label: 'Sector', type: 'text', width: '11rem' },
  { key: 'discount', label: 'Dto.', type: 'text', width: '6rem' },
  { key: 'balance', label: 'Saldo por cobrar', type: 'number', width: '10rem' },
  { key: 'term', label: 'Plazo de crédito', type: 'custom', width: '11rem' },
  { key: 'actions', label: '', type: 'custom', action: true, align: 'end', width: '3.5rem' },
];

const FILTER_KEYS = ['sector', 'term', 'seller'] as const;

/** CR-01 · Customers: search and filters in the URL, the list with its row menu, the total row, an XLSX export and the Excel import. */
@Component({
  selector: 'rs-crm-customers-page',
  imports: [
    ButtonComponent,
    CanDirective,
    DocTableCellDirective,
    DocTableComponent,
    EmptyStateIllustratedComponent,
    FilterBarProductsComponent,
    IconComponent,
    ImportCustomersDialog,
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
  templateUrl: './customers.page.html',
  styleUrl: '../crm-list.scss',
})
export class CrmCustomersPage extends CrmListBase<CrmCustomerListItem, CrmCustomerListQuery, CrmCustomerListResponse> {
  private readonly api = inject(CrmApi);
  private readonly toast = inject(ToastService);
  private readonly permissions = inject(RS_PERMISSIONS);

  protected readonly breadcrumbs = [{ label: 'Inicio', link: '/' }, { label: 'CRM', link: '/crm' }, { label: 'Clientes' }];
  protected readonly columns = COLUMNS;
  protected readonly filterKeys = FILTER_KEYS;
  protected readonly documentNames = ['cliente', 'clientes'] as const;
  protected readonly exporting = signal(false);
  protected readonly importOpen = signal(false);
  protected readonly options = signal<CrmOptions | null>(null);
  protected readonly pills = CREDIT_STATUS_PILLS;
  protected readonly termText = termText;

  protected readonly sectorOptions = computed<SelectOption<string>[]>(() => (this.options()?.sectors ?? []).map((sector) => ({ value: sector.id, label: sector.name })));
  protected readonly sellerOptions = computed<SelectOption<string>[]>(() => (this.options()?.sellers ?? []).map((seller) => ({ value: seller.id, label: seller.name })));
  protected readonly termFilterOptions = computed(() => termOptions(this.options()?.creditTermDays ?? [5, 15, 30]));

  protected readonly rows = computed<DocTableRow[]>(() =>
    this.items().map((item) => ({
      id: item.id,
      label: item.code,
      cells: {
        code: item.code,
        customer: item.name,
        sector: item.sectorName ?? '—',
        discount: discountText(item.discount),
        balance: formatBs(item.balance),
        term: termText(item.term),
        actions: null,
      },
    })),
  );
  protected readonly totals = computed(() => ({
    code: 'Total',
    customer: `${this.total()} ${this.total() === 1 ? 'cliente' : 'clientes'}`,
    sector: '',
    discount: '',
    balance: formatBs(this.data()?.totals.balance ?? '0'),
    term: '',
  }));

  constructor() {
    super();
    this.api.options().subscribe({ next: (options) => this.options.set(options), error: () => undefined });
  }

  protected parseFilter(key: string, raw: string | null): string | null {
    if (key === 'term') return parseTerm(raw);
    return raw && /^[0-9a-f-]{36}$/i.test(raw) ? raw : null;
  }

  protected toQuery(filters: ListFilters): CrmCustomerListQuery {
    return {
      q: filters.q || undefined,
      sectorId: filters.values['sector'] ?? undefined,
      term: filters.values['term'] ?? undefined,
      sellerId: filters.values['seller'] ?? undefined,
      page: filters.page,
      pageSize: CRM_PAGE_SIZE,
    };
  }

  protected fetchList(query: CrmCustomerListQuery) {
    return this.api.customers(query);
  }

  protected menuFor(): RowMenuItem[] {
    const items: RowMenuItem[] = [{ key: 'view', label: 'Ver cliente', icon: 'eye' }];
    if (this.permissions().has('crm.customers.manage')) items.push({ key: 'edit', label: 'Editar', icon: 'edit' });
    if (this.permissions().has('sales.quotes.manage')) items.push({ key: 'quote', label: 'Nueva cotización', icon: 'document' });
    return items;
  }

  protected menuLabel(item: CrmCustomerListItem): string {
    return `Acciones del cliente ${item.code}`;
  }

  protected onAction(item: CrmCustomerListItem, key: string) {
    if (key === 'view') void this.router.navigate(['/crm/customers', item.id]);
    if (key === 'edit') void this.router.navigate(['/crm/customers', item.id, 'edit']);
    if (key === 'quote') void this.router.navigate(['/sales/quotes/new'], { queryParams: { customerId: item.id } });
  }

  protected openNewCustomer() {
    void this.router.navigate(['/crm/customers/new']);
  }

  /** "Exportar": the XLSX of the rows that match the filters on screen, not only this page. */
  protected export() {
    if (this.exporting()) return;
    this.exporting.set(true);
    this.api.exportCustomers(this.toQuery(this.filters())).subscribe({
      next: (blob) => {
        saveBlob(blob, 'clientes.xlsx');
        this.exporting.set(false);
      },
      error: (err) => {
        this.exporting.set(false);
        this.toast.danger(crmMessage(problemOf(err)));
      },
    });
  }

  /** The import added customers: the list is read again from the first page. */
  protected imported() {
    this.retry();
  }
}
