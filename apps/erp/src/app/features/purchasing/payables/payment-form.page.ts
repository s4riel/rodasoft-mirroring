import { ChangeDetectionStrategy, Component, computed, DestroyRef, effect, inject, signal, untracked } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import {
  Decimal,
  laPazToday,
  SUPPLIER_PAYMENT_REFERENCE_MAX,
  validateAllocations,
  type Currency,
  type PaymentFormContext,
  type SupplierListItem,
  type SupplierPaymentMethod,
  type WithholdingPreviewRequest,
  type WithholdingPreviewResponse,
  WITHHOLDING_KIND_LABELS,
} from '@rodasoft/domain';
import {
  ButtonComponent,
  EmptyStateIllustratedComponent,
  FieldComponent,
  InputDirective,
  NoteComponent,
  NumericInputDirective,
  PageHeaderComponent,
  RadioCardComponent,
  RadioCardGroupComponent,
  SelectComponent,
  SkeletonComponent,
  SwitchComponent,
  ToastService,
} from '@rodasoft/ui';
import type { SelectOption } from '@rodasoft/ui';
import { catchError, of } from 'rxjs';
import { problemOf } from '../../../core/api-error';
import { formatDay, formatMoney, PAYABLE_STATUS_PILLS, purchasingMessage } from '../purchasing-format';
import { SuppliersApi } from '../suppliers/suppliers-api.service';
import { PayablesApi } from './payables-api.service';

type LoadState = 'loading' | 'ready' | 'forbidden' | 'error';

/**
 * CO-22 · Register or schedule a supplier payment. Supplier, the documents to pay (each with the amount to apply, up to its balance), the
 * date and the payment account are required; the reference and the method ("Transferencia" or "Cheque") complete it. A payment pays
 * documents of one currency, from an account of that currency. "Programar pago" lowers no balance until it is paid.
 */
@Component({
  selector: 'rs-payment-form-page',
  imports: [
    ButtonComponent,
    EmptyStateIllustratedComponent,
    FieldComponent,
    InputDirective,
    NoteComponent,
    NumericInputDirective,
    PageHeaderComponent,
    RadioCardComponent,
    RadioCardGroupComponent,
    SelectComponent,
    SkeletonComponent,
    SwitchComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './payment-form.page.html',
  styleUrl: './payment-form.page.scss',
})
export class PaymentFormPage {
  private readonly api = inject(PayablesApi);
  private readonly suppliersApi = inject(SuppliersApi);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly toast = inject(ToastService);
  private readonly destroyRef = inject(DestroyRef);

  private readonly invoiceHint = this.route.snapshot.queryParamMap.get('invoiceId');

  protected readonly referenceMax = SUPPLIER_PAYMENT_REFERENCE_MAX;
  protected readonly formatDay = formatDay;
  protected readonly pills = PAYABLE_STATUS_PILLS;
  protected readonly state = signal<LoadState>('loading');
  protected readonly errorMessage = signal('');
  protected readonly suppliers = signal<SupplierListItem[]>([]);
  protected readonly context = signal<PaymentFormContext | null>(null);
  protected readonly loadingInvoices = signal(false);

  protected readonly supplierId = signal<string | null>(null);
  /** What the user typed to apply to each invoice; empty = not paid in this payment. */
  protected readonly amounts = signal<Record<string, string>>({});
  protected readonly date = signal(laPazToday(new Date()));
  protected readonly accountId = signal<string | null>(null);
  protected readonly method = signal<SupplierPaymentMethod>('TRANSFER');
  protected readonly reference = signal('');
  protected readonly submitted = signal(false);
  protected readonly saving = signal(false);
  protected readonly submitError = signal<string | null>(null);

  /** "Asumir retención" (HU-CON-27): the company pays the withholding of the receipts on top, so the supplier gets the whole amount. */
  protected readonly assume = signal(false);
  protected readonly preview = signal<WithholdingPreviewResponse | null>(null);
  protected readonly previewError = signal<string | null>(null);
  protected readonly kindLabels = WITHHOLDING_KIND_LABELS;
  private previewSeq = 0;

  protected readonly breadcrumbs = [
    { label: 'Inicio', link: '/' },
    { label: 'Compras', link: '/purchasing' },
    { label: 'Cuentas por pagar', link: '/purchasing/payables' },
    { label: 'Registrar pago' },
  ];

  protected readonly supplierOptions = computed<SelectOption[]>(() => this.suppliers().map((supplier) => ({ value: supplier.id, label: `${supplier.code} · ${supplier.name}` })));
  protected readonly invoices = computed(() => this.context()?.invoices ?? []);
  private readonly typedAmount = (invoiceId: string): string => (this.amounts()[invoiceId] ?? '').replace(',', '.').trim();
  /** The invoices that have an amount typed. */
  protected readonly selected = computed(() => this.invoices().filter((invoice) => this.typedAmount(invoice.invoiceId) !== ''));
  protected readonly currency = computed<Currency | null>(() => this.selected()[0]?.currency ?? null);
  protected readonly mixedCurrencies = computed(() => new Set(this.selected().map((invoice) => invoice.currency)).size > 1);
  protected readonly accountOptions = computed<SelectOption[]>(() =>
    (this.context()?.accounts ?? []).filter((account) => !this.currency() || account.currency === this.currency()).map((account) => ({ value: account.id, label: `${account.name} · ${account.bankName} ${account.accountLabel} (${account.currency})` })),
  );
  protected readonly amountsValid = computed(() => {
    if (this.selected().length === 0) return false;
    return validateAllocations(this.selected().map((invoice) => ({ invoiceId: invoice.invoiceId, amount: this.typedAmount(invoice.invoiceId), balance: invoice.balance })), this.context()?.allowPartialPayments ?? true) === null;
  });
  /** The documents of this payment that are purchases without invoice: the ones that are withheld. */
  protected readonly receipts = computed(() => this.selected().filter((invoice) => invoice.documentKind === 'NO_INVOICE'));
  private readonly previewRequest = computed<WithholdingPreviewRequest | null>(() => {
    const supplierId = this.supplierId();
    if (!supplierId || this.receipts().length === 0 || !this.amountsValid()) return null;
    return { supplierId, assume: this.assume(), allocations: this.receipts().map((invoice) => ({ invoiceId: invoice.invoiceId, amount: Decimal.of(this.typedAmount(invoice.invoiceId)).toString() })) };
  });
  protected readonly invoiceNumberOf = (invoiceId: string): string => this.invoices().find((invoice) => invoice.invoiceId === invoiceId)?.invoiceNumber ?? '';
  protected readonly total = computed(() => this.selected().reduce((sum, invoice) => (/^\d{1,12}(\.\d{1,2})?$/.test(this.typedAmount(invoice.invoiceId)) ? sum.add(Decimal.of(this.typedAmount(invoice.invoiceId))) : sum), Decimal.zero()).toString());
  protected readonly totalText = computed(() => formatMoney(this.total(), this.currency() ?? 'BOB'));
  /** What leaves the bank: the total less the withholding the company keeps (nothing is kept back when it assumes it). */
  protected readonly bankText = computed(() => {
    const withheld = this.preview() && !this.assume() ? Decimal.of(this.preview()!.total) : Decimal.zero();
    return formatMoney(Decimal.of(this.total()).sub(withheld).toString(), this.currency() ?? 'BOB');
  });
  protected readonly withheldText = computed(() => formatMoney(this.preview()?.total ?? '0.00', 'BOB'));

  protected readonly errors = computed<Record<string, string>>(() => {
    if (!this.submitted()) return {};
    const out: Record<string, string> = {};
    if (!this.supplierId()) out['supplier'] = 'Elige el proveedor.';
    if (this.selected().length === 0) out['documents'] = 'Elige al menos un documento y escribe cuánto pagas.';
    else if (this.mixedCurrencies()) out['documents'] = 'Un pago cubre documentos de una sola moneda.';
    else if (!this.amountsValid()) out['documents'] = this.context()?.allowPartialPayments ? 'Revisa los montos: mayores que cero, con hasta dos decimales y sin pasar del saldo.' : 'La empresa solo permite pagar el saldo completo de cada documento.';
    if (!this.date()) out['date'] = 'Elige la fecha del pago.';
    if (!this.accountId()) out['account'] = 'Elige la cuenta de pago.';
    return out;
  });

  constructor() {
    this.load();
    effect(() => {
      const request = this.previewRequest();
      untracked(() => this.refreshPreview(request));
    });
  }

  private refreshPreview(request: WithholdingPreviewRequest | null) {
    const seq = ++this.previewSeq;
    this.previewError.set(null);
    if (!request) {
      this.preview.set(null);
      return;
    }
    this.api
      .previewWithholdings(request)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (response) => {
          if (seq === this.previewSeq) this.preview.set(response);
        },
        error: (err: unknown) => {
          if (seq !== this.previewSeq) return;
          this.preview.set(null);
          this.previewError.set(purchasingMessage(problemOf(err)));
        },
      });
  }

  protected load() {
    this.state.set('loading');
    const supplierId = this.route.snapshot.queryParamMap.get('supplierId');
    this.suppliersApi
      .list({ pageSize: 100 })
      .pipe(catchError(() => of({ items: [] as SupplierListItem[] })), takeUntilDestroyed(this.destroyRef))
      .subscribe((result) => {
        this.suppliers.set(result.items);
        this.loadContext(supplierId, true);
      });
  }

  /** Reads the accounts and the invoices of the supplier; the first load also decides the state of the screen. */
  private loadContext(supplierId: string | null, first = false) {
    this.loadingInvoices.set(true);
    this.api
      .formContext(supplierId ?? undefined)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (context) => {
          this.context.set(context);
          this.supplierId.set(supplierId);
          this.amounts.set({});
          this.accountId.set(null);
          // opened from a document: that invoice starts with its whole balance
          const hinted = context.invoices.find((invoice) => invoice.invoiceId === this.invoiceHint);
          if (first && hinted) this.amounts.set({ [hinted.invoiceId]: hinted.balance });
          this.loadingInvoices.set(false);
          this.state.set('ready');
        },
        error: (err: unknown) => {
          const problem = problemOf(err);
          this.loadingInvoices.set(false);
          this.errorMessage.set(purchasingMessage(problem));
          this.state.set(problem.status === 403 ? 'forbidden' : 'error');
        },
      });
  }

  protected setSupplier(value: unknown) {
    this.loadContext(typeof value === 'string' && value ? value : null);
  }

  protected amountOf(invoiceId: string): string {
    return this.amounts()[invoiceId] ?? '';
  }

  protected setAmount(invoiceId: string, text: string) {
    this.amounts.update((current) => ({ ...current, [invoiceId]: text }));
    this.submitError.set(null);
  }

  /** "Todo": applies the whole balance of the invoice, or takes it out again. */
  protected toggleAll(invoiceId: string, balance: string) {
    this.setAmount(invoiceId, this.amountOf(invoiceId) === balance ? '' : balance);
  }

  protected setMethod(value: unknown) {
    if (value === 'TRANSFER' || value === 'CHEQUE') this.method.set(value);
  }

  protected setAccount(value: unknown) {
    this.accountId.set(typeof value === 'string' && value ? value : null);
  }

  protected cancel() {
    void this.router.navigate(['/purchasing/payables']);
  }

  /** `schedule`: "Programar pago"; otherwise "Registrar pago". */
  protected save(schedule: boolean) {
    if (this.saving()) return;
    this.submitted.set(true);
    if (Object.keys(this.errors()).length > 0 || !this.supplierId() || !this.accountId()) return;
    this.saving.set(true);
    this.submitError.set(null);
    this.api
      .create({
        supplierId: this.supplierId() as string,
        date: this.date(),
        paymentAccountId: this.accountId() as string,
        method: this.method(),
        reference: this.reference().trim() || null,
        allocations: this.selected().map((invoice) => ({ invoiceId: invoice.invoiceId, amount: Decimal.of(this.typedAmount(invoice.invoiceId)).toString() })),
        schedule,
        ...(this.receipts().length > 0 ? { assumeWithholding: this.assume() } : {}),
      })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (payment) => {
          this.saving.set(false);
          this.toast.success(schedule ? `Pago ${payment.number} programado` : `Pago ${payment.number} registrado`);
          void this.router.navigate(['/purchasing/payables/payments', payment.id]);
        },
        error: (err: unknown) => {
          this.saving.set(false);
          this.submitError.set(purchasingMessage(problemOf(err)));
        },
      });
  }
}
