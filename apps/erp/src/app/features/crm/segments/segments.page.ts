import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { CrmOptions, CrmSegmentItem, CrmSegmentListQuery, CrmSegmentListResponse, SegmentStatus } from '@rodasoft/domain';
import {
  ButtonComponent,
  CanDirective,
  DocTableCellDirective,
  DocTableColumn,
  DocTableComponent,
  DocTableRow,
  EmptyStateIllustratedComponent,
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
import { CrmApi } from '../crm-api.service';
import { CRM_PAGE_SIZE, crmMessage, describeRules, formatBs } from '../crm-format';
import { CrmListBase, type ListFilters } from '../crm-list.base';
import { SegmentExportDialog } from './segment-export.dialog';

const COLUMNS: DocTableColumn[] = [
  { key: 'code', label: 'Código', type: 'custom', width: '6rem' },
  { key: 'name', label: 'Segmento', type: 'text', width: '14rem' },
  { key: 'rule', label: 'Regla', type: 'text' },
  { key: 'customers', label: 'Clientes', type: 'number', width: '7rem' },
  { key: 'purchases', label: 'Compras del año', type: 'number', width: '10rem' },
  { key: 'status', label: 'Estado', type: 'custom', width: '8rem' },
  { key: 'actions', label: '', type: 'custom', action: true, align: 'end', width: '3.5rem' },
];

const FILTER_KEYS = ['rule', 'status', 'owner'] as const;
const RULE_OPTIONS: SelectOption<string>[] = [
  { value: 'SECTOR', label: 'Sector' },
  { value: 'LAST_PURCHASE', label: 'Última compra' },
  { value: 'DISCOUNT', label: 'Descuento' },
  { value: 'CREDIT_TERM', label: 'Plazo de crédito' },
  { value: 'SELLER', label: 'Vendedor' },
];
const STATUS_OPTIONS: SelectOption<SegmentStatus>[] = [
  { value: 'ACTIVE', label: 'Activo' },
  { value: 'DRAFT', label: 'Borrador' },
];

/** CR-09 · Segments (HU-CRM-04, 11): the rules of each one in words, the customers that meet them now, what they bought this year, and the export. */
@Component({
  selector: 'rs-segments-page',
  imports: [
    ButtonComponent,
    CanDirective,
    DocTableCellDirective,
    DocTableComponent,
    EmptyStateIllustratedComponent,
    IconComponent,
    PageHeaderComponent,
    PaginationComponent,
    RouterLink,
    RowActionComponent,
    SegmentExportDialog,
    SelectComponent,
    SkeletonComponent,
    StatusPillComponent,
    ToastOutletComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './segments.page.html',
  styleUrl: '../crm-list.scss',
})
export class SegmentsPage extends CrmListBase<CrmSegmentItem, CrmSegmentListQuery, CrmSegmentListResponse> {
  private readonly api = inject(CrmApi);
  private readonly toast = inject(ToastService);

  protected readonly breadcrumbs = [{ label: 'Inicio', link: '/' }, { label: 'CRM', link: '/crm' }, { label: 'Segmentos' }];
  protected readonly columns = COLUMNS;
  protected readonly filterKeys = FILTER_KEYS;
  protected readonly documentNames = ['segmento', 'segmentos'] as const;
  protected readonly ruleOptions = RULE_OPTIONS;
  protected readonly statusOptions = STATUS_OPTIONS;
  protected readonly options = signal<CrmOptions | null>(null);
  protected readonly exportOpen = signal(false);
  protected readonly exportTarget = signal<CrmSegmentItem | null>(null);

  protected readonly sellerOptions = computed<SelectOption<string>[]>(() => (this.options()?.sellers ?? []).map((seller) => ({ value: seller.id, label: seller.name })));
  private readonly names = computed(() => {
    const sectors = new Map((this.options()?.sectors ?? []).map((sector) => [sector.id, sector.name]));
    const sellers = new Map((this.options()?.sellers ?? []).map((seller) => [seller.id, seller.name]));
    return { sector: (id: string) => sectors.get(id) ?? 'desconocido', seller: (id: string) => sellers.get(id) ?? 'desconocido' };
  });
  protected readonly rows = computed<DocTableRow[]>(() =>
    this.items().map((item) => ({
      id: item.id,
      label: item.code,
      cells: { code: item.code, name: item.name, rule: describeRules(item.rules, this.names()), customers: item.customers, purchases: formatBs(item.purchasesYear), status: null, actions: null },
    })),
  );
  protected readonly totals = computed(() => ({
    code: 'Total',
    name: `${this.total()} ${this.total() === 1 ? 'segmento' : 'segmentos'}`,
    rule: '',
    customers: this.data()?.totals.customers ?? 0,
    purchases: formatBs(this.data()?.totals.purchasesYear ?? '0'),
    status: '',
  }));

  constructor() {
    super();
    this.api.options().subscribe({ next: (options) => this.options.set(options), error: () => undefined });
  }

  protected parseFilter(key: string, raw: string | null): string | null {
    if (key === 'rule') return RULE_OPTIONS.some((option) => option.value === raw) ? raw : null;
    if (key === 'status') return raw === 'ACTIVE' || raw === 'DRAFT' ? raw : null;
    return raw && /^[0-9a-f-]{36}$/i.test(raw) ? raw : null;
  }

  protected toQuery(filters: ListFilters): CrmSegmentListQuery {
    return {
      rule: (filters.values['rule'] as CrmSegmentListQuery['rule']) ?? undefined,
      status: (filters.values['status'] as SegmentStatus | null) ?? undefined,
      ownerId: filters.values['owner'] ?? undefined,
      page: filters.page,
      pageSize: CRM_PAGE_SIZE,
    };
  }

  protected fetchList(query: CrmSegmentListQuery) {
    return this.api.segments(query);
  }

  protected menuFor(): RowMenuItem[] {
    return [
      { key: 'edit', label: 'Editar', icon: 'edit' },
      { key: 'export', label: 'Exportar', icon: 'export' },
      { key: 'delete', label: 'Eliminar', icon: 'trash' },
    ];
  }

  protected onAction(item: CrmSegmentItem, key: string) {
    if (key === 'edit') void this.router.navigate(['/crm/segments', item.id, 'edit']);
    if (key === 'export') {
      this.exportTarget.set(item);
      this.exportOpen.set(true);
    }
    if (key === 'delete') {
      this.api.removeSegment(item.id).subscribe({
        next: () => {
          this.toast.success(`Segmento ${item.code} eliminado.`);
          this.retry();
        },
        error: (err: unknown) => this.toast.danger(crmMessage(problemOf(err))),
      });
    }
  }

  protected openNew() {
    void this.router.navigate(['/crm/segments/new']);
  }
}
