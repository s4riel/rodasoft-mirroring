import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { CrmCreditListItem, CrmCreditListQuery, CrmOptions, Page } from '@rodasoft/domain';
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
import { CRM_PAGE_SIZE, CREDIT_STATUS_OPTIONS, CREDIT_STATUS_PILLS, crmMessage, discountText, formatBs, parseCreditStatus, parseTerm, termOptions, termText } from '../crm-format';
import { CrmListBase, type ListFilters } from '../crm-list.base';

const COLUMNS: DocTableColumn[] = [
  { key: 'code', label: 'Código', type: 'custom', width: '7rem' },
  { key: 'customer', label: 'Cliente', type: 'text' },
  { key: 'term', label: 'Plazo', type: 'text', width: '11rem' },
  { key: 'discount', label: 'Dto.', type: 'text', width: '7rem' },
  { key: 'balance', label: 'Saldo por cobrar', type: 'number', width: '10rem' },
  { key: 'status', label: 'Estado', type: 'custom', width: '9rem' },
  { key: 'actions', label: '', type: 'custom', action: true, align: 'end', width: '3.5rem' },
];

const FILTER_KEYS = ['term', 'status', 'seller'] as const;

/** CR-03 · Credits tab (HU-CRM-05): who has credit, for how long, the discount, the balance and its status; Management defines "Plazo y descuento". */
@Component({
  selector: 'rs-crm-credits-page',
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
  templateUrl: './credits.page.html',
  styleUrl: '../crm-list.scss',
})
export class CrmCreditsPage extends CrmListBase<CrmCreditListItem, CrmCreditListQuery, Page<CrmCreditListItem>> {
  private readonly api = inject(CrmApi);
  private readonly toast = inject(ToastService);

  protected readonly breadcrumbs = [{ label: 'Inicio', link: '/' }, { label: 'CRM', link: '/crm' }, { label: 'Créditos' }];
  protected readonly columns = COLUMNS;
  protected readonly filterKeys = FILTER_KEYS;
  protected readonly documentNames = ['cliente', 'clientes'] as const;
  protected readonly exporting = signal(false);
  protected readonly options = signal<CrmOptions | null>(null);
  protected readonly pills = CREDIT_STATUS_PILLS;
  protected readonly statusOptions = CREDIT_STATUS_OPTIONS;

  protected readonly termFilterOptions = computed(() => termOptions(this.options()?.creditTermDays ?? [5, 15, 30]));
  protected readonly sellerOptions = computed<SelectOption<string>[]>(() => (this.options()?.sellers ?? []).map((seller) => ({ value: seller.id, label: seller.name })));
  protected readonly rows = computed<DocTableRow[]>(() =>
    this.items().map((item) => ({
      id: item.id,
      label: item.code,
      cells: { code: item.code, customer: item.name, term: termText(item.term), discount: discountText(item.discount), balance: formatBs(item.balance), status: null, actions: null },
    })),
  );

  constructor() {
    super();
    this.api.options().subscribe({ next: (options) => this.options.set(options), error: () => undefined });
  }

  protected parseFilter(key: string, raw: string | null): string | null {
    if (key === 'term') return parseTerm(raw);
    if (key === 'status') return parseCreditStatus(raw);
    return raw && /^[0-9a-f-]{36}$/i.test(raw) ? raw : null;
  }

  protected toQuery(filters: ListFilters): CrmCreditListQuery {
    return {
      q: filters.q || undefined,
      term: filters.values['term'] ?? undefined,
      status: parseCreditStatus(filters.values['status']) ?? undefined,
      sellerId: filters.values['seller'] ?? undefined,
      page: filters.page,
      pageSize: CRM_PAGE_SIZE,
    };
  }

  protected fetchList(query: CrmCreditListQuery) {
    return this.api.credits(query);
  }

  protected menuFor(): RowMenuItem[] {
    return [{ key: 'view', label: 'Ver cliente', icon: 'eye' }, { key: 'credit', label: 'Definir plazo', icon: 'edit' }];
  }

  protected onAction(item: CrmCreditListItem, key: string) {
    if (key === 'view') void this.router.navigate(['/crm/customers', item.id]);
    if (key === 'credit') void this.router.navigate(['/crm/credits', item.id]);
  }

  protected export() {
    if (this.exporting()) return;
    this.exporting.set(true);
    this.api.exportCredits(this.toQuery(this.filters())).subscribe({
      next: (blob) => {
        saveBlob(blob, 'creditos.xlsx');
        this.exporting.set(false);
      },
      error: (err) => {
        this.exporting.set(false);
        this.toast.danger(crmMessage(problemOf(err)));
      },
    });
  }
}
