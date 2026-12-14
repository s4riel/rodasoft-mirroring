import { ChangeDetectionStrategy, Component, computed, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { WITHHOLDING_KIND_LABELS, type SupplierPaymentDetail } from '@rodasoft/domain';
import {
  ButtonComponent,
  CanDirective,
  DocTableColumn,
  DocTableComponent,
  EmptyStateIllustratedComponent,
  KpiCardComponent,
  ModalComponent,
  NoteComponent,
  PageHeaderComponent,
  SkeletonComponent,
  StatusPillComponent,
  ToastService,
} from '@rodasoft/ui';
import { problemOf } from '../../../core/api-error';
import { saveBlob } from '../../../core/file-download';
import { formatDay, formatInstantDay, formatMoney, PAYMENT_METHOD_LABELS, PAYMENT_STATUS_PILLS, purchasingMessage } from '../purchasing-format';
import { PayablesApi } from './payables-api.service';

type LoadState = 'loading' | 'ready' | 'forbidden' | 'error';

const COLUMNS: DocTableColumn[] = [
  { key: 'invoice', label: 'Factura', type: 'code', width: '12rem' },
  { key: 'amount', label: 'Monto aplicado', type: 'number', width: '14rem' },
];

/**
 * CO-23 · A payment: its status ("Pagado" or "Programado"), the documents it pays with the amount applied to each, the account, the
 * method and the reference. A scheduled payment can be paid or cancelled from here.
 */
@Component({
  selector: 'rs-payment-detail-page',
  imports: [
    ButtonComponent,
    CanDirective,
    DocTableComponent,
    EmptyStateIllustratedComponent,
    KpiCardComponent,
    ModalComponent,
    NoteComponent,
    PageHeaderComponent,
    RouterLink,
    SkeletonComponent,
    StatusPillComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './payment-detail.page.html',
  styleUrl: './payment-detail.page.scss',
})
export class PaymentDetailPage {
  private readonly api = inject(PayablesApi);
  private readonly route = inject(ActivatedRoute);
  private readonly toast = inject(ToastService);
  private readonly destroyRef = inject(DestroyRef);

  private readonly id = this.route.snapshot.paramMap.get('id') ?? '';

  protected readonly columns = COLUMNS;
  protected readonly withholdingKinds = WITHHOLDING_KIND_LABELS;
  protected readonly formatDay = formatDay;
  protected readonly formatInstantDay = formatInstantDay;
  protected readonly methods = PAYMENT_METHOD_LABELS;
  protected readonly state = signal<LoadState>('loading');
  protected readonly errorMessage = signal('');
  protected readonly detail = signal<SupplierPaymentDetail | null>(null);
  protected readonly busy = signal(false);
  protected readonly cancelOpen = signal(false);

  protected readonly breadcrumbs = computed(() => [
    { label: 'Inicio', link: '/' },
    { label: 'Compras', link: '/purchasing' },
    { label: 'Cuentas por pagar', link: '/purchasing/payables' },
    { label: this.detail()?.number ?? 'Pago' },
  ]);
  protected readonly pill = computed(() => (this.detail() ? PAYMENT_STATUS_PILLS[this.detail()!.status] : null));
  protected readonly bankText = computed(() => (this.detail() ? formatMoney(this.detail()!.bankTotal, this.detail()!.currency) : ''));
  protected readonly totalText = computed(() => (this.detail() ? formatMoney(this.detail()!.total, this.detail()!.currency) : ''));
  protected readonly rows = computed(() =>
    (this.detail()?.lines ?? []).map((line) => ({
      id: line.invoiceId,
      label: line.invoiceNumber,
      cells: { invoice: line.invoiceNumber, amount: formatMoney(line.amount, this.detail()!.currency) },
    })),
  );

  constructor() {
    this.load();
  }

  protected load() {
    this.state.set('loading');
    this.api
      .payment(this.id)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (detail) => {
          this.detail.set(detail);
          this.state.set('ready');
        },
        error: (err: unknown) => {
          const problem = problemOf(err);
          this.errorMessage.set(purchasingMessage(problem));
          this.state.set(problem.status === 403 ? 'forbidden' : 'error');
        },
      });
  }

  protected pay() {
    this.run((current) => this.api.pay(this.id, current.updatedAt), (payment) => `Pago ${payment.number} registrado`);
  }

  protected confirmCancel() {
    this.run((current) => this.api.cancel(this.id, current.updatedAt), (payment) => `Pago ${payment.number} anulado`);
  }

  private run(call: (current: SupplierPaymentDetail) => ReturnType<PayablesApi['payment']>, success: (payment: SupplierPaymentDetail) => string) {
    const current = this.detail();
    if (!current || this.busy()) return;
    this.busy.set(true);
    call(current)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (payment) => {
          this.detail.set(payment);
          this.busy.set(false);
          this.cancelOpen.set(false);
          this.toast.success(success(payment));
        },
        error: (err: unknown) => {
          this.busy.set(false);
          this.cancelOpen.set(false);
          this.toast.danger(purchasingMessage(problemOf(err)));
          // someone else moved the payment: show what it is now
          this.load();
        },
      });
  }

  /** Downloads the voucher of one withholding (HU-CON-27). */
  protected downloadVoucher(id: string, number: string) {
    this.api
      .withholdingVoucher(id)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({ next: (blob) => saveBlob(blob, `comprobante-${number}.pdf`), error: (err: unknown) => this.toast.danger(purchasingMessage(problemOf(err))) });
  }
}
