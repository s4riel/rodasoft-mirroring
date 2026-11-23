import { ChangeDetectionStrategy, Component, computed, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { isNitFormatValid, normalizeNit, type PurchaseInvoiceDetail } from '@rodasoft/domain';
import {
  ButtonComponent,
  CanDirective,
  EmptyStateIllustratedComponent,
  FieldComponent,
  InputDirective,
  KpiCardComponent,
  ModalComponent,
  NoteComponent,
  PageHeaderComponent,
  SkeletonComponent,
  StatusPillComponent,
  ToastOutletComponent,
  ToastService,
} from '@rodasoft/ui';
import { problemOf } from '../../../core/api-error';
import { formatDay, formatInstantDay, formatMoney, INVOICE_STATUS_PILLS, NIT_STATUS_PILLS, periodLabel, purchasingMessage } from '../purchasing-format';
import { PurchaseInvoicesApi } from './invoices-api.service';

type LoadState = 'loading' | 'ready' | 'forbidden' | 'error';

/**
 * A purchase invoice: its figures, the entry it wrote in the purchases VAT book and, when the NIT of the supplier is observed, the
 * warning of CO-20 with "Corregir NIT". Correcting asks the SIN again (optionally with a corrected NIT) and shows what it answered.
 * A draft offers "Editar" and "Registrar".
 */
@Component({
  selector: 'rs-purchase-invoice-detail-page',
  imports: [
    ButtonComponent,
    CanDirective,
    EmptyStateIllustratedComponent,
    FieldComponent,
    InputDirective,
    KpiCardComponent,
    ModalComponent,
    NoteComponent,
    PageHeaderComponent,
    RouterLink,
    SkeletonComponent,
    StatusPillComponent,
    ToastOutletComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './invoice-detail.page.html',
  styleUrl: './invoice-detail.page.scss',
})
export class PurchaseInvoiceDetailPage {
  private readonly api = inject(PurchaseInvoicesApi);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly toast = inject(ToastService);
  private readonly destroyRef = inject(DestroyRef);

  private readonly id = this.route.snapshot.paramMap.get('id') ?? '';

  protected readonly formatDay = formatDay;
  protected readonly formatInstantDay = formatInstantDay;
  protected readonly nitPills = NIT_STATUS_PILLS;
  protected readonly state = signal<LoadState>('loading');
  protected readonly errorMessage = signal('');
  protected readonly detail = signal<PurchaseInvoiceDetail | null>(null);
  protected readonly busy = signal(false);
  protected readonly nitOpen = signal(false);
  protected readonly nitText = signal('');
  protected readonly nitError = signal('');
  protected readonly nitResult = signal<'verified' | 'observed' | null>(null);

  protected readonly breadcrumbs = computed(() => [
    { label: 'Inicio', link: '/' },
    { label: 'Compras', link: '/purchasing' },
    { label: 'Facturas de compra', link: '/purchasing/invoices' },
    { label: this.detail()?.invoiceNumber ?? 'Factura' },
  ]);
  protected readonly pill = computed(() => (this.detail() ? INVOICE_STATUS_PILLS[this.detail()!.status] : null));
  protected readonly totalText = computed(() => (this.detail() ? formatMoney(this.detail()!.total, this.detail()!.currency) : ''));
  protected readonly creditText = computed(() => (this.detail() ? formatMoney(this.detail()!.vatCredit, this.detail()!.currency) : ''));
  protected readonly balanceText = computed(() => (this.detail() ? formatMoney(this.detail()!.balance, this.detail()!.currency) : ''));
  protected readonly bookPeriod = computed(() => (this.detail()?.book ? periodLabel(this.detail()!.book!.period) : ''));

  constructor() {
    this.load();
  }

  protected load() {
    this.state.set('loading');
    this.api
      .detail(this.id)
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

  protected edit() {
    void this.router.navigate(['/purchasing/invoices', this.id, 'edit']);
  }

  protected register() {
    const current = this.detail();
    if (!current || this.busy()) return;
    this.busy.set(true);
    this.api
      .register(this.id, current.updatedAt)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (invoice) => {
          this.detail.set(invoice);
          this.busy.set(false);
          this.toast.success(`Factura ${invoice.invoiceNumber} registrada`);
        },
        error: (err: unknown) => {
          this.busy.set(false);
          this.toast.danger(purchasingMessage(problemOf(err)));
          // someone else moved the invoice: show what it is now
          this.load();
        },
      });
  }

  protected openNit() {
    this.nitText.set('');
    this.nitError.set('');
    this.nitResult.set(null);
    this.nitOpen.set(true);
  }

  /** Asks the SIN again; a corrected NIT is checked for format here and on the server. */
  protected verifyNit() {
    if (this.busy()) return;
    const typed = this.nitText().trim();
    if (typed && !isNitFormatValid(normalizeNit(typed))) {
      this.nitError.set('El NIT no tiene un formato válido.');
      return;
    }
    this.nitError.set('');
    this.busy.set(true);
    this.api
      .verifyNit(this.id, typed || null)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (result) => {
          this.busy.set(false);
          this.detail.set(result.invoice);
          this.nitResult.set(result.verified ? 'verified' : 'observed');
          if (result.verified) this.toast.success('NIT verificado: la factura quedó registrada');
        },
        error: (err: unknown) => {
          this.busy.set(false);
          this.nitError.set(purchasingMessage(problemOf(err)));
        },
      });
  }
}
