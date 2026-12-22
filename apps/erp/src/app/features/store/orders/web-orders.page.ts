import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { WEB_PAYMENT_STATUSES, type WebOrderListItem, type WebOrderListQuery, type WebOrderListResponse, type WebPaymentStatus } from '@rodasoft/domain';
import {
  ButtonComponent,
  DocTableCellDirective,
  DocTableColumn,
  DocTableComponent,
  DocTableRow,
  EmptyStateIllustratedComponent,
  FilterBarProductsComponent,
  PageHeaderComponent,
  PaginationComponent,
  SelectComponent,
  SelectOption,
  SkeletonComponent,
} from '@rodasoft/ui';
import { tap } from 'rxjs';
import { DocumentListBase } from '../../sales/quotes/document-list.base';
import type { DocumentUrlFilters } from '../../sales/quotes/quote-format';
import { StoreApi } from '../store-api.service';
import { formatBs, formatDateTime, FULFILLMENT_LABELS, PAYMENT_METHOD_LABELS, PAYMENT_STATUS_PILLS } from '../store-format';

const COLUMNS: DocTableColumn[] = [
  { key: 'number', label: 'N.º', type: 'custom', width: '8rem' },
  { key: 'customer', label: 'Cliente', type: 'text' },
  { key: 'phone', label: 'Teléfono', type: 'text', width: '8rem' },
  { key: 'delivery', label: 'Entrega', type: 'text', width: '9rem' },
  { key: 'method', label: 'Pago', type: 'text', width: '8rem' },
  { key: 'date', label: 'Fecha', type: 'number', width: '10rem' },
  { key: 'total', label: 'Total', type: 'number', width: '8rem' },
  { key: 'status', label: 'Estado', type: 'status', width: '11rem' },
];

/** HU-TIE-01 · the web orders inbox. */
@Component({
  selector: 'rs-web-orders-page',
  imports: [
    ButtonComponent,
    DocTableCellDirective,
    DocTableComponent,
    EmptyStateIllustratedComponent,
    FilterBarProductsComponent,
    PageHeaderComponent,
    PaginationComponent,
    RouterLink,
    SelectComponent,
    SkeletonComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './web-orders.page.html',
  styleUrls: ['../../settings/settings-list.scss', './web-orders.page.scss'],
})
export class WebOrdersPage extends DocumentListBase<WebPaymentStatus, WebOrderListItem, WebOrderListQuery, WebOrderListResponse> {
  private readonly api = inject(StoreApi);

  protected readonly breadcrumbs = [{ label: 'Inicio', link: '/' }, { label: 'Tienda en línea', link: '/store' }, { label: 'Pedidos web' }];
  protected readonly columns = COLUMNS;
  protected readonly documentNames = ['pedido', 'pedidos'] as const;
  /** The counts of the last answer, so the filter says how many there are of each. */
  private readonly counts = signal<Record<WebPaymentStatus, number> | null>(null);
  protected readonly statusOptions = computed<SelectOption[]>(() => [
    { value: '', label: 'Todos los estados' },
    ...WEB_PAYMENT_STATUSES.map((status) => ({
      value: status,
      label: this.counts() ? `${PAYMENT_STATUS_PILLS[status].label} (${this.counts()![status]})` : PAYMENT_STATUS_PILLS[status].label,
    })),
  ]);
  protected readonly toReview = computed(() => this.data()?.counts.IN_REVIEW ?? 0);
  protected readonly rows = computed<DocTableRow[]>(() =>
    this.items().map((order) => ({
      id: order.id,
      label: order.number,
      cells: {
        number: order.number,
        customer: order.customerName,
        phone: order.contactPhone,
        delivery: FULFILLMENT_LABELS[order.fulfillment],
        method: PAYMENT_METHOD_LABELS[order.paymentMethod],
        date: formatDateTime(order.createdAt),
        total: formatBs(order.total),
        status: PAYMENT_STATUS_PILLS[order.paymentStatus],
      },
    })),
  );

  protected parseStatus(raw: string | null): WebPaymentStatus | null {
    return WEB_PAYMENT_STATUSES.find((status) => status === raw) ?? null;
  }

  protected toQuery(filters: DocumentUrlFilters<WebPaymentStatus>): WebOrderListQuery {
    return { q: filters.q || undefined, status: filters.status ?? undefined, page: filters.page };
  }

  protected fetchList(query: WebOrderListQuery) {
    return this.api.orders(query).pipe(
      // the counts stay in the filter while the next page loads
      tap((response) => this.counts.set(response.counts)),
    );
  }
}
