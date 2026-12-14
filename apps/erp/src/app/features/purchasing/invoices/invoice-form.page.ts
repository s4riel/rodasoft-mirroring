import { ChangeDetectionStrategy, Component, computed, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import {
  amountInBob,
  Decimal,
  laPazToday,
  payableDueDate,
  PURCHASE_INVOICE_AUTHORIZATION_MAX,
  PURCHASE_INVOICE_NOTES_MAX,
  PURCHASE_INVOICE_NUMBER_MAX,
  purchaseInvoiceFigures,
  validatePurchaseInvoice,
  PURCHASE_DOCUMENT_KIND_LABELS,
  WITHHOLDING_KIND_LABELS,
  WITHHOLDING_KINDS,
  type Currency,
  type PurchaseDocumentKind,
  type PurchaseInvoiceDetail,
  type PurchaseInvoiceFormContext,
  type SupplierListItem,
  type WithholdingKind,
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
  TextareaDirective,
  ToastService,
} from '@rodasoft/ui';
import type { SelectOption } from '@rodasoft/ui';
import { catchError, forkJoin, of } from 'rxjs';
import { problemOf } from '../../../core/api-error';
import { formatDay, formatMoney, purchasingMessage } from '../purchasing-format';
import { SuppliersApi } from '../suppliers/suppliers-api.service';
import { PurchaseInvoicesApi } from './invoices-api.service';

type LoadState = 'loading' | 'ready' | 'forbidden' | 'error';

/**
 * CO-19 · Register a purchase invoice and CO-20 · the same form for a supplier with an observed NIT. Supplier, number, date and total
 * are required (the authorization too, for a domestic supplier); the order and receipt come from `?receiptId=` or `?orderId=`.
 * "Con crédito fiscal" shows the 13 % that is included; it is disabled for a foreign supplier and for an observed NIT, which registers
 * the invoice without credit (Bs 0,00) until the NIT is fixed. The due date is the date plus the term of the supplier.
 * "Guardar borrador" writes nothing to the VAT book or the balance. A saved draft is edited here too (`/:id/edit`).
 */
@Component({
  selector: 'rs-purchase-invoice-form-page',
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
    TextareaDirective,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './invoice-form.page.html',
  styleUrl: './invoice-form.page.scss',
})
export class PurchaseInvoiceFormPage {
  private readonly api = inject(PurchaseInvoicesApi);
  private readonly suppliersApi = inject(SuppliersApi);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly toast = inject(ToastService);
  private readonly destroyRef = inject(DestroyRef);

  private readonly invoiceId = this.route.snapshot.paramMap.get('id');

  protected readonly numberMax = PURCHASE_INVOICE_NUMBER_MAX;
  protected readonly authorizationMax = PURCHASE_INVOICE_AUTHORIZATION_MAX;
  protected readonly notesMax = PURCHASE_INVOICE_NOTES_MAX;
  protected readonly formatDay = formatDay;

  protected readonly state = signal<LoadState>('loading');
  protected readonly errorMessage = signal('');
  protected readonly context = signal<PurchaseInvoiceFormContext | null>(null);
  protected readonly existing = signal<PurchaseInvoiceDetail | null>(null);
  protected readonly suppliers = signal<SupplierListItem[]>([]);
  protected readonly termDays = signal<number | null>(null);

  protected readonly supplierId = signal<string | null>(null);
  protected readonly invoiceNumber = signal('');
  protected readonly documentKind = signal<PurchaseDocumentKind>('INVOICE');
  protected readonly withholdingKind = signal<WithholdingKind>('GOODS');
  protected readonly authorizationCode = signal('');
  protected readonly date = signal(laPazToday(new Date()));
  protected readonly currency = signal<Currency>('BOB');
  protected readonly total = signal('');
  protected readonly withVatCredit = signal(true);
  protected readonly notes = signal('');
  protected readonly submitted = signal(false);
  protected readonly saving = signal(false);
  protected readonly submitError = signal<string | null>(null);

  protected readonly supplierOptions = computed<SelectOption[]>(() => this.suppliers().map((supplier) => ({ value: supplier.id, label: `${supplier.code} · ${supplier.name}` })));
  protected readonly supplier = computed(() => this.suppliers().find((supplier) => supplier.id === this.supplierId()) ?? null);
  protected readonly foreign = computed(() => this.supplier()?.origin === 'FOREIGN');
  protected readonly observed = computed(() => !!this.supplier() && this.supplier()!.origin === 'DOMESTIC' && this.supplier()!.nitStatus !== 'VERIFIED');
  /** A purchase without invoice (a receipt): no authorization code, no VAT credit, in bolivianos, and the payment withholds IUE and IT. */
  protected readonly noInvoice = computed(() => this.documentKind() === 'NO_INVOICE');
  protected readonly kindLabels = PURCHASE_DOCUMENT_KIND_LABELS;
  protected readonly withholdingOptions: SelectOption[] = WITHHOLDING_KINDS.map((value) => ({ value, label: WITHHOLDING_KIND_LABELS[value] }));
  protected readonly creditDisabled = computed(() => this.foreign() || this.observed() || this.noInvoice());
  protected readonly rate = computed(() => (this.currency() === 'USD' ? (this.existing()?.exchangeRate ?? this.context()?.usdExchangeRate ?? '1.0000') : '1.0000'));
  protected readonly rateText = computed(() => (this.currency() === 'USD' ? `Bs ${this.rate().replace('.', ',')} por USD` : 'No aplica en bolivianos'));

  protected readonly totalValid = computed(() => /^\d{1,12}(\.\d{1,2})?$/.test(this.total().replace(',', '.').trim()) && !Decimal.of(this.total().replace(',', '.').trim()).isZero());
  private readonly totalText = computed(() => (this.totalValid() ? Decimal.of(this.total().replace(',', '.').trim()).toString() : '0.00'));
  protected readonly figures = computed(() => {
    const supplier = this.supplier();
    if (!supplier || !this.totalValid()) return null;
    return purchaseInvoiceFigures({ origin: supplier.origin, nitStatus: supplier.nitStatus, withVatCredit: !this.noInvoice() && this.withVatCredit(), total: this.totalText(), exchangeRate: this.rate() });
  });
  protected readonly creditText = computed(() => (this.figures() ? formatMoney(this.figures()!.vatCredit, this.currency()) : formatMoney('0.00', this.currency())));
  protected readonly dueDateText = computed(() => {
    const term = this.termDays();
    return term === null || !/^\d{4}-\d{2}-\d{2}$/.test(this.date()) ? '—' : formatDay(payableDueDate(this.date(), term));
  });
  protected readonly bookTotalText = computed(() => (this.totalValid() && this.currency() === 'USD' ? formatMoney(amountInBob(this.totalText(), this.rate()), 'BOB') : ''));

  protected readonly errors = computed<Record<string, string>>(() => {
    if (!this.submitted()) return {};
    const out: Record<string, string> = {};
    if (!this.supplierId()) out['supplier'] = 'Elige el proveedor.';
    const checks = validatePurchaseInvoice({
      origin: this.supplier()?.origin ?? 'DOMESTIC',
      invoiceNumber: this.invoiceNumber(),
      authorizationCode: this.authorizationCode(),
      date: this.date(),
      total: this.total().replace(',', '.').trim(),
      documentKind: this.documentKind(),
    });
    for (const check of checks) {
      if (check.field === 'invoiceNumber') out['invoiceNumber'] = this.noInvoice() ? 'Escribe el número del recibo.' : 'Escribe el número de la factura.';
      if (check.field === 'authorizationCode') out['authorizationCode'] = 'Escribe el código de autorización.';
      if (check.field === 'date') out['date'] = 'Elige una fecha válida.';
      if (check.field === 'total') out['total'] = 'Escribe un total mayor que cero, con hasta dos decimales.';
    }
    return out;
  });

  protected readonly title = computed(() => (this.invoiceId ? 'Editar factura de compra' : 'Registrar factura de compra'));
  protected readonly breadcrumbs = computed(() => [
    { label: 'Inicio', link: '/' },
    { label: 'Compras', link: '/purchasing' },
    { label: 'Facturas de compra', link: '/purchasing/invoices' },
    { label: this.invoiceId ? 'Editar' : 'Registrar' },
  ]);

  constructor() {
    this.load();
  }

  protected load() {
    this.state.set('loading');
    const query = { receiptId: this.route.snapshot.queryParamMap.get('receiptId') ?? undefined, orderId: this.route.snapshot.queryParamMap.get('orderId') ?? undefined };
    forkJoin({
      context: this.api.formContext(this.invoiceId ? {} : query),
      suppliers: this.suppliersApi.list({ pageSize: 100 }).pipe(catchError(() => of({ items: [] as SupplierListItem[] }))),
      existing: this.invoiceId ? this.api.detail(this.invoiceId) : of(null),
    })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: ({ context, suppliers, existing }) => {
          this.context.set(context);
          this.suppliers.set(suppliers.items);
          if (existing) this.fill(existing);
          else this.prefill(context);
          this.state.set('ready');
        },
        error: (err: unknown) => {
          const problem = problemOf(err);
          this.errorMessage.set(purchasingMessage(problem));
          this.state.set(problem.status === 403 ? 'forbidden' : 'error');
        },
      });
  }

  private prefill(context: PurchaseInvoiceFormContext) {
    if (context.supplier) this.setSupplier(context.supplier.id);
    if (context.currency) this.currency.set(context.currency);
    if (context.suggestedTotal) this.total.set(context.suggestedTotal);
  }

  private fill(detail: PurchaseInvoiceDetail) {
    this.existing.set(detail);
    this.setSupplier(detail.supplier.id);
    this.invoiceNumber.set(detail.invoiceNumber);
    this.documentKind.set(detail.documentKind);
    this.withholdingKind.set(detail.withholdingKind);
    this.authorizationCode.set(detail.authorizationCode);
    this.date.set(detail.date);
    this.currency.set(detail.currency);
    this.total.set(detail.total);
    this.withVatCredit.set(detail.withVatCredit);
    this.notes.set(detail.notes ?? '');
    this.termDays.set(detail.paymentTermDays);
  }

  protected setSupplier(value: unknown) {
    const id = typeof value === 'string' && value ? value : null;
    this.supplierId.set(id);
    this.termDays.set(null);
    if (!id) return;
    const supplier = this.suppliers().find((candidate) => candidate.id === id);
    if (supplier && !this.context()?.currency && !this.existing()) this.currency.set(supplier.currency);
    // the due date needs the term of the supplier, which the list does not carry
    this.suppliersApi
      .detail(id)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({ next: (detail) => this.termDays.set(detail.paymentTermDays), error: () => this.termDays.set(null) });
  }

  protected setDocumentKind(value: unknown) {
    if (value !== 'INVOICE' && value !== 'NO_INVOICE') return;
    this.documentKind.set(value);
    // the withholding of a receipt is taken in bolivianos
    if (value === 'NO_INVOICE') this.currency.set('BOB');
  }

  protected setWithholdingKind(value: unknown) {
    if (value === 'GOODS' || value === 'SERVICES') this.withholdingKind.set(value);
  }

  protected setCurrency(value: unknown) {
    if (value === 'BOB' || value === 'USD') this.currency.set(value);
  }

  protected cancel() {
    void this.router.navigate(['/purchasing/invoices']);
  }

  /** `draft`: "Guardar borrador"; otherwise "Registrar factura". */
  protected save(draft: boolean) {
    if (this.saving()) return;
    this.submitted.set(true);
    if (Object.keys(this.errors()).length > 0) return;
    this.saving.set(true);
    this.submitError.set(null);
    const context = this.context();
    const existing = this.existing();
    const body = {
      supplierId: this.supplierId() as string,
      invoiceNumber: this.invoiceNumber().trim(),
      documentKind: this.documentKind(),
      ...(this.noInvoice() ? { withholdingKind: this.withholdingKind() } : {}),
      authorizationCode: this.foreign() || this.noInvoice() ? null : this.authorizationCode().trim(),
      date: this.date(),
      purchaseOrderId: existing ? (existing.order?.id ?? null) : (context?.order?.id ?? null),
      goodsReceiptId: existing ? (existing.receipt?.id ?? null) : (context?.receipt?.id ?? null),
      currency: this.currency(),
      total: this.totalText(),
      withVatCredit: this.creditDisabled() ? false : this.withVatCredit(),
      notes: this.notes().trim() || null,
      draft,
    };
    const call = existing ? this.api.update(existing.id, { ...body, expectedUpdatedAt: existing.updatedAt }) : this.api.create(body);
    call.pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (invoice) => {
        this.saving.set(false);
        this.toast.success(draft ? `Borrador de la factura ${invoice.invoiceNumber} guardado` : `Factura ${invoice.invoiceNumber} registrada`);
        void this.router.navigate(['/purchasing/invoices', invoice.id]);
      },
      error: (err: unknown) => {
        this.saving.set(false);
        this.submitError.set(purchasingMessage(problemOf(err)));
      },
    });
  }
}
