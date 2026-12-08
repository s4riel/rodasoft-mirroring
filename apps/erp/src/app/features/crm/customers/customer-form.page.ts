import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { customerDiscountInputValid, validateInvoiceDocument, type CreditMode, type CrmCustomerDetail, type CrmOptions, type CustomerDiscountType, type SaveCrmCustomerInput } from '@rodasoft/domain';
import {
  AvatarComponent,
  ButtonComponent,
  FieldComponent,
  FilterChipComponent,
  InputDirective,
  NoteComponent,
  PageHeaderComponent,
  RS_PERMISSIONS,
  SelectComponent,
  SkeletonComponent,
  StatusPillComponent,
  TextareaDirective,
  ToastOutletComponent,
  ToastService,
} from '@rodasoft/ui';
import type { SelectOption } from '@rodasoft/ui';
import { problemOf } from '../../../core/api-error';
import { CrmApi } from '../crm-api.service';
import { addDays, crmMessage, discountText, initialsOf, termText, todayLaPaz } from '../crm-format';

const DOCUMENT_TYPES: SelectOption<number>[] = [
  { value: 5, label: 'NIT' },
  { value: 1, label: 'CI' },
  { value: 2, label: 'Carnet de extranjería' },
  { value: 3, label: 'Pasaporte' },
  { value: 4, label: 'Otro documento' },
];

const INVOICE_DOCUMENT_ERRORS: Record<string, string> = {
  REQUIRED: 'Escribe el número de documento.',
  FORMAT: 'El documento no tiene un formato válido.',
  COMPLEMENT: 'El complemento no es válido.',
};

interface FormValue {
  name: string;
  documentType: number;
  documentNumber: string;
  complement: string;
  sectorId: string | null;
  assignedUserId: string | null;
  city: string;
  address: string;
  email: string;
  phone: string;
  active: boolean;
}

const EMPTY: FormValue = { name: '', documentType: 5, documentNumber: '', complement: '', sectorId: null, assignedUserId: null, city: '', address: '', email: '', phone: '', active: true };

/** The credit conditions the form edits. */
interface CreditValue {
  mode: CreditMode;
  termDays: number | null;
  until: string;
  discountType: CustomerDiscountType;
  discountValue: string;
}

const NO_CREDIT: CreditValue = { mode: 'CASH', termDays: null, until: '', discountType: 'NONE', discountValue: '0' };

/**
 * CR-02 · New customer / Edit customer. "Razón social" is the legal name; the NIT is checked "como en facturación" and must be unique. The
 * term and the discount are edited only with `crm.credit.approve` (they are read-only for a seller); changing them asks for a reason and goes
 * through the credit endpoint, so the change is audited with its reason.
 */
@Component({
  selector: 'rs-crm-customer-form-page',
  imports: [
    AvatarComponent,
    ButtonComponent,
    FieldComponent,
    FilterChipComponent,
    InputDirective,
    NoteComponent,
    PageHeaderComponent,
    RouterLink,
    SelectComponent,
    SkeletonComponent,
    StatusPillComponent,
    TextareaDirective,
    ToastOutletComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './customer-form.page.html',
  styleUrl: '../crm-form.scss',
})
export class CrmCustomerFormPage {
  private readonly api = inject(CrmApi);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly toast = inject(ToastService);
  private readonly permissions = inject(RS_PERMISSIONS);

  protected readonly customerId = this.route.snapshot.paramMap.get('id');
  protected readonly editing = this.customerId !== null;
  protected readonly documentTypes = DOCUMENT_TYPES;
  protected readonly breadcrumbs = [
    { label: 'Inicio', link: '/' },
    { label: 'CRM', link: '/crm' },
    { label: 'Clientes', link: '/crm/customers' },
    { label: this.editing ? 'Editar cliente' : 'Nuevo cliente' },
  ];

  protected readonly form = signal<FormValue>({ ...EMPTY });
  protected readonly credit = signal<CreditValue>({ ...NO_CREDIT });
  protected readonly reason = signal('');
  protected readonly options = signal<CrmOptions | null>(null);
  protected readonly loaded = signal<CrmCustomerDetail | null>(null);
  protected readonly loading = signal(this.editing);
  protected readonly loadFailed = signal('');
  protected readonly saving = signal(false);
  protected readonly submitted = signal(false);
  protected readonly submitError = signal<string | null>(null);
  protected readonly duplicateId = signal<string | null>(null);

  protected readonly canEditCredit = computed(() => this.permissions().has('crm.credit.approve'));
  protected readonly sectorOptions = computed<SelectOption<string>[]>(() => (this.options()?.sectors ?? []).map((sector) => ({ value: sector.id, label: sector.name })));
  protected readonly sellerOptions = computed<SelectOption<string>[]>(() => (this.options()?.sellers ?? []).map((seller) => ({ value: seller.id, label: seller.name })));
  protected readonly termDays = computed(() => this.options()?.creditTermDays ?? [5, 15, 30]);
  protected readonly minUntil = computed(() => addDays(todayLaPaz(), 1));

  /** The conditions as they are stored, to know whether the form changed them. */
  private readonly savedCredit = computed<CreditValue>(() => {
    const customer = this.loaded();
    if (!customer) return { ...NO_CREDIT };
    return {
      mode: customer.creditUntil ? 'UNTIL' : customer.creditEnabled ? 'DAYS' : 'CASH',
      termDays: customer.creditTermDays,
      until: customer.creditUntil ?? '',
      discountType: customer.discount.type,
      discountValue: customer.discount.value,
    };
  });
  protected readonly creditChanged = computed(() => {
    const now = this.credit();
    const saved = this.savedCredit();
    return now.mode !== saved.mode || now.termDays !== saved.termDays || now.until !== saved.until || now.discountType !== saved.discountType || Number(now.discountValue) !== Number(saved.discountValue);
  });
  protected readonly needsReason = computed(() => this.editing && this.canEditCredit() && this.creditChanged());

  protected readonly errors = computed<Record<string, string>>(() => {
    if (!this.submitted()) return {};
    const value = this.form();
    const errors: Record<string, string> = {};
    if (!value.name.trim()) errors['name'] = 'Escribe la razón social.';
    const document = validateInvoiceDocument(value.documentType, value.documentNumber, value.complement || null);
    if (!document.valid) errors['documentNumber'] = INVOICE_DOCUMENT_ERRORS[document.error] ?? 'El documento no es válido.';
    if (value.email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.email.trim())) errors['email'] = 'El correo no es válido.';
    const credit = this.credit();
    if (this.canEditCredit()) {
      if (credit.mode === 'UNTIL' && (!credit.until || credit.until < this.minUntil())) errors['until'] = 'Elige una fecha posterior a hoy.';
      if (credit.discountType !== 'NONE' && !customerDiscountInputValid(credit.discountType, credit.discountValue)) errors['discount'] = 'Escribe un descuento válido.';
      if (this.needsReason() && !this.reason().trim()) errors['reason'] = 'Escribe el motivo del cambio.';
    }
    return errors;
  });

  protected readonly preview = computed(() => {
    const value = this.form();
    const credit = this.credit();
    const sector = this.sectorOptions().find((option) => option.value === value.sectorId)?.label;
    const term = credit.mode === 'CASH' ? { kind: 'CASH' as const } : credit.mode === 'UNTIL' ? { kind: 'UNTIL' as const, day: credit.until || '' } : { kind: 'DAYS' as const, days: credit.termDays ?? 0 };
    return {
      name: value.name.trim() || 'Nuevo cliente',
      initials: initialsOf(value.name || 'NC'),
      code: this.loaded()?.code ?? 'CL-xxx (nuevo)',
      nit: value.documentNumber.trim() || '—',
      sector: sector ?? '—',
      term: term.kind === 'UNTIL' && !term.day ? 'Fecha personalizada' : term.kind === 'DAYS' && !term.days ? 'Contado' : termText(term),
      discount: discountText({ type: credit.discountType, value: credit.discountValue }),
    };
  });

  constructor() {
    this.api.options().subscribe({ next: (options) => this.options.set(options), error: () => undefined });
    if (this.customerId) this.load(this.customerId);
  }

  protected load(id: string) {
    this.loading.set(true);
    this.loadFailed.set('');
    this.api.customer(id).subscribe({
      next: (customer) => {
        this.loaded.set(customer);
        this.form.set({
          name: customer.name,
          documentType: customer.documentType,
          documentNumber: customer.documentNumber,
          complement: customer.complement ?? '',
          sectorId: customer.sectorId,
          assignedUserId: customer.assignedUserId,
          city: customer.city ?? '',
          address: customer.address ?? '',
          email: customer.email ?? '',
          phone: customer.phone ?? '',
          active: customer.status === 'ACTIVE',
        });
        this.credit.set({ ...this.savedCredit() });
        this.loading.set(false);
      },
      error: (err: unknown) => {
        this.loading.set(false);
        this.loadFailed.set(crmMessage(problemOf(err)));
      },
    });
  }

  protected set<K extends keyof FormValue>(key: K, value: FormValue[K]) {
    this.form.update((current) => ({ ...current, [key]: value }));
  }

  protected setMode(mode: CreditMode) {
    this.credit.update((current) => ({ ...current, mode, termDays: mode === 'DAYS' ? (current.termDays ?? this.termDays()[0] ?? 30) : null, until: mode === 'UNTIL' ? current.until : '' }));
  }

  protected setDays(days: number) {
    this.credit.update((current) => ({ ...current, mode: 'DAYS', termDays: days, until: '' }));
  }

  protected setUntil(until: string) {
    this.credit.update((current) => ({ ...current, until }));
  }

  protected setDiscountValue(discountValue: string) {
    this.credit.update((current) => ({ ...current, discountValue }));
  }

  protected setDiscountType(type: unknown) {
    const discountType = type === 'PERCENT' || type === 'AMOUNT' ? type : 'NONE';
    this.credit.update((current) => ({ ...current, discountType, discountValue: discountType === 'NONE' ? '0' : current.discountValue === '0' ? '' : current.discountValue }));
  }

  protected cancel() {
    void this.router.navigate(this.customerId ? ['/crm/customers', this.customerId] : ['/crm/customers']);
  }

  protected save() {
    if (this.saving()) return;
    this.submitted.set(true);
    this.submitError.set(null);
    this.duplicateId.set(null);
    if (Object.keys(this.errors()).length > 0) return;
    const value = this.form();
    const body: SaveCrmCustomerInput = {
      name: value.name.trim(),
      documentType: value.documentType,
      documentNumber: value.documentNumber.trim(),
      complement: value.complement.trim() || null,
      email: value.email.trim() || null,
      phone: value.phone.trim() || null,
      city: value.city.trim() || null,
      address: value.address.trim() || null,
      sectorId: value.sectorId,
      assignedUserId: value.assignedUserId,
      status: value.active ? 'ACTIVE' : 'INACTIVE',
      ...(this.loaded() ? { expectedUpdatedAt: this.loaded()?.updatedAt } : {}),
    };
    this.saving.set(true);
    const request = this.customerId ? this.api.updateCustomer(this.customerId, body) : this.api.createCustomer(body);
    request.subscribe({
      next: (customer) => this.afterSave(customer),
      error: (err: unknown) => this.fail(err),
    });
  }

  /** The record is saved: if Management changed the term or the discount, they go through the credit endpoint with their reason. */
  private afterSave(customer: CrmCustomerDetail) {
    const credit = this.credit();
    const change = this.canEditCredit() && (this.editing ? this.creditChanged() : credit.mode !== 'CASH' || credit.discountType !== 'NONE');
    const done = (saved: CrmCustomerDetail) => {
      this.saving.set(false);
      if (saved.warning === 'SIAT_UNAVAILABLE') this.toast.warning('El SIAT no respondió: el cliente se guardó y su NIT se verificará al facturar.');
      else this.toast.success(this.editing ? 'Cliente actualizado.' : `Cliente ${saved.code} creado.`);
      void this.router.navigate(['/crm/customers', saved.id]);
    };
    if (!change) return done(customer);
    this.api
      .setCredit(customer.id, {
        mode: credit.mode,
        termDays: credit.mode === 'DAYS' ? credit.termDays : null,
        until: credit.mode === 'UNTIL' ? credit.until : null,
        discountType: credit.discountType,
        discountValue: credit.discountType === 'NONE' ? '0' : credit.discountValue,
        reason: this.editing ? this.reason().trim() : 'Alta del cliente',
      })
      .subscribe({
        next: (saved) => done({ ...saved, ...(customer.warning ? { warning: customer.warning } : {}) }),
        error: (err: unknown) => {
          // the customer exists now: the conditions are retried from its record
          this.saving.set(false);
          this.toast.warning(`Cliente guardado, pero no se pudo cambiar el plazo: ${crmMessage(problemOf(err))}`);
          void this.router.navigate(['/crm/customers', customer.id]);
        },
      });
  }

  private fail(err: unknown) {
    this.saving.set(false);
    const problem = problemOf(err);
    if (problem.code === 'CUSTOMER_DOCUMENT_DUPLICATED') {
      this.duplicateId.set((problem.details as { customer?: { id: string } } | undefined)?.customer?.id ?? null);
    }
    this.submitError.set(crmMessage(problem));
  }
}
