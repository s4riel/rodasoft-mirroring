import { ChangeDetectionStrategy, Component, computed, DestroyRef, inject, OnInit, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { creditDueText, Decimal, salesLineSpecText, type SaleDetail, type SaleDetailLine, type SalesLineSpec } from '@rodasoft/domain';
import {
  ButtonComponent,
  CanDirective,
  DocTableCell,
  DocTableCellDirective,
  DocTableColumn,
  DocTableComponent,
  DocTableRow,
  EmptyStateIllustratedComponent,
  FieldComponent,
  IconComponent,
  FlagComponent,
  FLAG_COUNTRIES,
  type FlagCountry,
  InputDirective,
  KpiCardComponent,
  ModalComponent,
  NoteComponent,
  PageHeaderComponent,
  PaginationComponent,
  ProductThumbComponent,
  RS_PERMISSIONS,
  SkeletonComponent,
  StatusPillComponent,
  ToastService,
} from '@rodasoft/ui';
import { problemOf } from '../../../core/api-error';
import { formatBs, formatDateTime } from '../cash/cash-format';
import { openTab, POPUP_BLOCKED_MESSAGE } from '../receipts/open-tab';
import { returnStatusPill } from '../returns/returns-format';
import { documentText } from '../customers/customer-format';
import { PosApi } from '../pos/pos-api.service';
import { SaleCancellationDialog } from './sale-cancellation.dialog';
import { cancelledSummary, cancellationReasonLabel, historyLabel, invoiceLabel, PAYMENT_METHOD_LABELS, SALE_STATUS_PILLS } from './sale-format';
import { SalesHistoryApi } from './sales-history-api.service';

type LoadState = 'loading' | 'ready' | 'error' | 'forbidden';

/** Lines per page of the products table (client side: the whole sale comes in one answer). */
export const LINES_PAGE_SIZE = 20;

const LINE_COLUMNS: DocTableColumn[] = [
  { key: 'code', label: 'Código', type: 'code', width: '7rem' },
  { key: 'name', label: 'Producto', type: 'custom' },
  { key: 'quantity', label: 'Cant.', type: 'number', width: '4.5rem' },
  { key: 'unitPrice', label: 'Precio', type: 'number', width: '6.5rem' },
  { key: 'lineTotal', label: 'Total', type: 'number', width: '6.5rem' },
];

/**
 * VP-02 · Detail of a sale: products, payment, linked invoice and history, with reprint and e-mail. It also asks for the
 * cancellation of the sale (VP-15a, HU-VEN-14) and shows it while it waits for Management (VP-15).
 */
@Component({
  selector: 'rs-sale-detail-page',
  imports: [
    ButtonComponent,
    CanDirective,
    DocTableCellDirective,
    DocTableComponent,
    EmptyStateIllustratedComponent,
    FieldComponent,
    FlagComponent,
    IconComponent,
    InputDirective,
    KpiCardComponent,
    ModalComponent,
    NoteComponent,
    PageHeaderComponent,
    PaginationComponent,
    ProductThumbComponent,
    RouterLink,
    SaleCancellationDialog,
    SkeletonComponent,
    StatusPillComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './sale-detail.page.html',
  styleUrl: './sale-detail.page.scss',
})
export class SaleDetailPage implements OnInit {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly api = inject(SalesHistoryApi);
  private readonly posApi = inject(PosApi);
  private readonly toast = inject(ToastService);
  private readonly permissions = inject(RS_PERMISSIONS);
  private readonly destroyRef = inject(DestroyRef);

  protected readonly lineColumns = LINE_COLUMNS;
  protected readonly specText = (line: { spec: SalesLineSpec }) => salesLineSpecText(line.spec);

  /** The line of a table row (the name cell shows its measures and type); row ids are the line positions. */
  protected lineOf(rowId: string): SaleDetailLine | null {
    return this.detail()?.lines[Number(rowId)] ?? null;
  }
  protected flagOf(line: SaleDetailLine): FlagCountry | null {
    const code = line.country?.code;
    return code && (FLAG_COUNTRIES as readonly string[]).includes(code) ? (code as FlagCountry) : null;
  }
  protected readonly skeletonRows = Array.from({ length: 4 }, (_, i) => i);
  protected readonly state = signal<LoadState>('loading');
  protected readonly errorMessage = signal('');
  protected readonly detail = signal<SaleDetail | null>(null);

  protected readonly emailOpen = signal(false);
  protected readonly email = signal('');
  protected readonly emailSending = signal(false);
  protected readonly canSend = computed(() => this.email().trim() !== '' && !this.emailSending());

  protected readonly cancelOpen = signal(false);
  protected readonly withdrawOpen = signal(false);
  protected readonly withdrawing = signal(false);
  /** The sale can be asked to be cancelled (the button also needs the permission). */
  protected readonly canRequestCancellation = computed(() => (this.detail()?.cancellation.canRequest ?? false) && !this.hasReturns());
  /** A sale with a return that is not rejected cannot be cancelled any more (HU-VEN-21). */
  private readonly hasReturns = computed(() => (this.detail()?.returns ?? []).some((r) => r.status !== 'REJECTED'));
  protected readonly canReturn = computed(() => this.detail()?.returnable ?? false);
  protected readonly returns = computed(() =>
    (this.detail()?.returns ?? []).map((r) => ({
      id: r.id,
      number: r.number,
      total: formatBs(r.total),
      status: returnStatusPill({ status: r.status, creditNoteStatus: null }).label,
      when: formatDateTime(r.createdAt),
    })),
  );
  /** The request waiting for Management, as the banner of VP-15 says it. */
  protected readonly pending = computed(() => {
    const p = this.detail()?.cancellation.pending;
    if (!p) return null;
    return {
      canWithdraw: p.canWithdraw,
      text: `Solicitada por ${p.requestedBy} el ${formatDateTime(p.requestedAt)} · motivo: ${cancellationReasonLabel(p.reason).toLowerCase()}. La factura sigue válida.`,
      comment: p.comment,
    };
  });

  /** How the last request ended, for the banners of VP-15d (cancelled) and of a rejection (back to paid). */
  protected readonly decision = computed(() => {
    const d = this.detail();
    const last = d?.cancellation.lastDecision;
    if (!d || !last) return null;
    const when = `${last.decidedBy} el ${formatDateTime(last.decidedAt)}`;
    if (last.status === 'APPROVED' && d.status === 'CANCELLED') {
      return {
        approved: true,
        title: 'Venta anulada',
        text: cancelledSummary(d, d.cancellation.impact),
        by: `Aprobada por ${when}`,
        comment: last.comment,
      };
    }
    if (last.status === 'REJECTED' && d.status === 'COMPLETED') {
      return { approved: false, title: 'Anulación rechazada', text: `Rechazada por ${when}.`, by: '', comment: last.comment };
    }
    return null;
  });

  protected readonly breadcrumbs = computed(() => [
    { label: 'Inicio', link: '/' },
    { label: 'Ventas y POS', link: '/sales' },
    { label: 'Ventas realizadas', link: '/sales/history' },
    { label: this.detail()?.number ?? 'Venta' },
  ]);

  protected readonly pill = computed(() => {
    const d = this.detail();
    return d ? SALE_STATUS_PILLS[d.status] : null;
  });
  protected readonly createdText = computed(() => formatDateTime(this.detail()?.createdAt ?? ''));
  protected readonly customerDocument = computed(() => {
    const c = this.detail()?.customer;
    return c ? documentText({ documentType: c.documentType, documentNumber: c.documentNumber, complement: null }) : '';
  });
  protected readonly invoiceText = computed(() => {
    const i = this.detail()?.invoice;
    return i ? invoiceLabel(i.status, i.number) : '';
  });
  protected readonly invoicePending = computed(() => this.detail()?.invoice.status === 'PENDING');

  protected readonly lineRows = computed<DocTableRow[]>(() =>
    (this.detail()?.lines ?? []).map((l, index) => ({
      id: String(index),
      label: l.code,
      cells: { code: l.code, name: l.name, quantity: l.quantity, unitPrice: formatBs(l.unitPrice), lineTotal: formatBs(l.lineTotal) },
    })),
  );
  protected readonly page = signal(1);
  protected readonly pageCount = computed(() => Math.max(1, Math.ceil((this.detail()?.lines.length ?? 0) / LINES_PAGE_SIZE)));
  protected readonly pagedRows = computed(() => {
    const page = Math.min(this.page(), this.pageCount());
    return this.lineRows().slice((page - 1) * LINES_PAGE_SIZE, page * LINES_PAGE_SIZE);
  });
  protected readonly rangeText = computed(() => {
    const total = this.detail()?.lines.length ?? 0;
    if (!total) return '';
    const from = (Math.min(this.page(), this.pageCount()) - 1) * LINES_PAGE_SIZE + 1;
    const to = Math.min(total, from + LINES_PAGE_SIZE - 1);
    return `${from}–${to} de ${total} ${total === 1 ? 'producto' : 'productos'}`;
  });

  protected readonly totalText = computed(() => formatBs(this.detail()?.total ?? '0'));
  protected readonly unitsText = computed(() => String((this.detail()?.lines ?? []).reduce((sum, l) => sum + l.quantity, 0)));
  protected readonly methodsText = computed(() => [...new Set((this.detail()?.payments ?? []).map((p) => PAYMENT_METHOD_LABELS[p.method]))].join(' + '));
  /** The invoice opens in the invoicing module, for who may see invoices; everyone else reads its number. */
  protected readonly canOpenInvoice = computed(() => this.permissions().has('invoicing.invoices.view'));

  protected readonly lineTotals = computed<Record<string, DocTableCell> | null>(() => {
    const d = this.detail();
    if (!d) return null;
    return { code: 'Total', name: '', quantity: d.lines.reduce((sum, l) => sum + l.quantity, 0), unitPrice: '', lineTotal: formatBs(d.total) };
  });

  /** The amounts between the lines and the total: only the ones that apply. */
  protected readonly adjustments = computed(() => {
    const d = this.detail();
    if (!d) return [];
    const rows = [{ label: 'Subtotal', value: formatBs(d.subtotal) }];
    if (!Decimal.of(d.discountAmount).isZero()) rows.push({ label: 'Descuento', value: `−${formatBs(d.discountAmount)}` });
    if (!Decimal.of(d.roundingAmount).isZero()) rows.push({ label: 'Redondeo', value: formatBs(d.roundingAmount) });
    return rows;
  });

  protected readonly payments = computed(() =>
    (this.detail()?.payments ?? []).map((p) => ({
      // a credit payment says when it falls due (HU-VEN-34)
      method: p.method === 'CREDIT' && p.dueDate ? creditDueText(p.dueDate) : PAYMENT_METHOD_LABELS[p.method],
      amount: formatBs(p.amount),
      change: Decimal.of(p.change).isZero() ? null : formatBs(p.change),
      reference: p.reference,
    })),
  );

  protected readonly history = computed(() =>
    (this.detail()?.history ?? []).map((h) => ({ label: historyLabel(h), at: formatDateTime(h.at), by: h.userName })),
  );

  ngOnInit() {
    this.load();
  }

  protected load() {
    this.state.set('loading');
    const id = this.route.snapshot.paramMap.get('id') ?? '';
    this.api
      .detail(id)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (detail) => {
          this.detail.set(detail);
          this.email.set(detail.customer.email ?? '');
          this.state.set('ready');
          // the row menu of the list sends here to ask for the cancellation
          const asked = this.route.snapshot.queryParamMap.get('cancel') === '1';
          if (asked && detail.cancellation.canRequest && this.permissions().has('sales.cancellations.request')) this.cancelOpen.set(true);
        },
        error: (err: unknown) => {
          const problem = problemOf(err);
          this.errorMessage.set(problem.message);
          this.state.set(problem.status === 403 ? 'forbidden' : 'error');
        },
      });
  }

  /** Opens the ticket in its own tab; the print page records the reprint. */
  protected reprint() {
    const d = this.detail();
    if (!d) return;
    const url = this.router.serializeUrl(this.router.createUrlTree(['/sales/receipts', d.id, 'print'], { queryParams: { reprint: 1 } }));
    if (!openTab(url)) this.toast.warning(POPUP_BLOCKED_MESSAGE);
  }

  /** Reloads the sale without the skeleton, so the page does not flash after an action. */
  private refreshHistory() {
    const id = this.detail()?.id;
    if (!id) return;
    this.api
      .detail(id)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({ next: (detail) => this.detail.set(detail), error: () => undefined });
  }

  protected toggleEmail() {
    this.emailOpen.update((open) => !open);
  }

  protected submitEmail() {
    const d = this.detail();
    if (!d || !this.canSend()) return;
    this.emailSending.set(true);
    this.posApi.sendReceiptEmail(d.id, this.email().trim()).subscribe({
      next: () => {
        this.emailSending.set(false);
        this.emailOpen.set(false);
        this.toast.success('Comprobante en camino a ' + this.email().trim());
        this.refreshHistory();
      },
      error: (err: unknown) => {
        this.emailSending.set(false);
        this.toast.danger(problemOf(err).message);
      },
    });
  }

  /** Opens the return form with this sale preselected (VP-10). */
  protected registerReturn() {
    const number = this.detail()?.number;
    if (number) void this.router.navigate(['/sales/returns/new'], { queryParams: { sale: number } });
  }

  /** Opens the page where Management decides the request (VP-15c). */
  protected reviewRequest() {
    const id = this.detail()?.id;
    if (id) void this.router.navigate(['/sales/history', id, 'cancellation']);
  }

  /** The request was saved: the sale now waits for Management. */
  protected onRequested() {
    this.toast.success('Solicitud de anulación enviada a Gerencia');
    this.refreshHistory();
  }

  protected withdraw() {
    const d = this.detail();
    if (!d || this.withdrawing()) return;
    this.withdrawing.set(true);
    this.api
      .withdrawCancellation(d.id)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => {
          this.withdrawing.set(false);
          this.withdrawOpen.set(false);
          this.toast.success('Solicitud de anulación retirada');
          this.refreshHistory();
        },
        error: (err: unknown) => {
          this.withdrawing.set(false);
          this.withdrawOpen.set(false);
          this.toast.danger(problemOf(err).message);
          // another user may have decided in between: show what the sale is now
          this.refreshHistory();
        },
      });
  }

  protected back() {
    void this.router.navigate(['/sales/history']);
  }
}
