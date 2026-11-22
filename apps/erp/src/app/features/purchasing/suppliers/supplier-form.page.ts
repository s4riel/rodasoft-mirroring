import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import {
  supplierCurrencyFor,
  supplierTermLabel,
  validateSupplierInput,
  type SupplierCountryOption,
  type SupplierDetail,
  type SupplierFieldError,
  type SupplierOrigin,
  type SupplierWriteRequest,
} from '@rodasoft/domain';
import {
  ButtonComponent,
  EmptyStateIllustratedComponent,
  FieldComponent,
  InputDirective,
  NoteComponent,
  PageHeaderComponent,
  RadioCardComponent,
  RadioCardGroupComponent,
  SelectComponent,
  SkeletonComponent,
  StatusPillComponent,
  TextareaDirective,
  ToastOutletComponent,
  ToastService,
} from '@rodasoft/ui';
import { problemOf } from '../../../core/api-error';
import { CURRENCY_LABELS, formatMoney, identificationOf, purchasingMessage } from '../purchasing-format';
import { SuppliersApi } from './suppliers-api.service';

type NitCheckState = 'idle' | 'checking' | 'verified' | 'observed' | 'unavailable' | 'invalid';

interface FormValue {
  origin: SupplierOrigin;
  name: string;
  nit: string;
  countryId: string | null;
  paymentTermDays: string;
  advancePercent: string;
  address: string;
  phone: string;
  email: string;
  contactName: string;
  categories: string;
  notes: string;
}

const EMPTY = (origin: SupplierOrigin): FormValue => ({
  origin,
  name: '',
  nit: '',
  countryId: null,
  paymentTermDays: origin === 'DOMESTIC' ? '30' : '0',
  advancePercent: origin === 'DOMESTIC' ? '' : '50',
  address: '',
  phone: '',
  email: '',
  contactName: '',
  categories: '',
  notes: '',
});

const FIELD_ERRORS: Record<string, string> = {
  'name.REQUIRED': 'Escribe el nombre o la razón social.',
  'name.TOO_LONG': 'El nombre es demasiado largo.',
  'nit.REQUIRED': 'Un proveedor nacional necesita su NIT.',
  'nit.FORMAT': 'El NIT debe tener entre 5 y 13 dígitos.',
  'countryId.REQUIRED': 'Elige el país de origen.',
  'paymentTermDays.INVALID': 'Escribe los días de plazo (de 0 a 365).',
  'advancePercent.INVALID': 'El anticipo debe ser un porcentaje entre 0 y 100.',
  'advancePercent.NOT_FOREIGN': 'Solo un proveedor del exterior tiene anticipo.',
};

/**
 * CO-03 · New domestic supplier and CO-03b · foreign supplier, also the edit form. The "VISTA PREVIA" card reads the same signals
 * as the form, so it shows what is typed as it is typed. The NIT of a domestic supplier is checked with the SIN on demand and
 * again when it is saved; a foreign supplier has none ("Sin NIT (exterior)") and so no VAT credit.
 */
@Component({
  selector: 'rs-supplier-form-page',
  imports: [
    ButtonComponent,
    EmptyStateIllustratedComponent,
    FieldComponent,
    InputDirective,
    NoteComponent,
    PageHeaderComponent,
    RadioCardComponent,
    RadioCardGroupComponent,
    SelectComponent,
    SkeletonComponent,
    StatusPillComponent,
    TextareaDirective,
    ToastOutletComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './supplier-form.page.html',
  styleUrl: './supplier-form.page.scss',
})
export class SupplierFormPage {
  private readonly api = inject(SuppliersApi);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly toast = inject(ToastService);

  /** Set when the route is `/:id/edit`. */
  protected readonly supplierId = this.route.snapshot.paramMap.get('id');
  protected readonly editing = this.supplierId !== null;

  protected readonly breadcrumbs = [
    { label: 'Inicio', link: '/' },
    { label: 'Compras', link: '/purchasing' },
    { label: 'Proveedores', link: '/purchasing/suppliers' },
    { label: this.editing ? 'Editar proveedor' : 'Nuevo proveedor' },
  ];

  protected readonly loading = signal(this.editing);
  protected readonly loadFailed = signal('');
  protected readonly forbidden = signal(false);
  protected readonly countries = signal<SupplierCountryOption[]>([]);
  protected readonly saving = signal(false);
  protected readonly submitted = signal(false);
  protected readonly nitCheck = signal<{ state: NitCheckState; text: string }>({ state: 'idle', text: '' });
  /** Field errors the server found (a duplicate NIT, a country that is gone). */
  protected readonly serverErrors = signal<Record<string, string>>({});

  protected readonly form = signal<FormValue>(EMPTY('DOMESTIC'));
  protected readonly origin = computed(() => this.form().origin);
  private readonly nitText = computed(() => this.form().nit);
  protected readonly domestic = computed(() => this.origin() === 'DOMESTIC');
  protected readonly currency = computed(() => supplierCurrencyFor(this.origin()));
  protected readonly currencyLabel = computed(() => CURRENCY_LABELS[this.currency()]);
  protected readonly countryOptions = computed(() => this.countries().map((country) => ({ value: country.id, label: country.name })));

  /** The request the form would send; the preview and the validation read it. */
  private readonly request = computed<SupplierWriteRequest>(() => {
    const f = this.form();
    return {
      name: f.name,
      origin: f.origin,
      nit: f.origin === 'DOMESTIC' ? f.nit.trim() : null,
      countryId: f.origin === 'FOREIGN' ? f.countryId : null,
      paymentTermDays: f.paymentTermDays.trim() === '' ? Number.NaN : Number(f.paymentTermDays),
      advancePercent: f.origin === 'FOREIGN' && f.advancePercent.trim() !== '' ? f.advancePercent.trim().replace(',', '.') : null,
      address: f.address.trim() || null,
      phone: f.phone.trim() || null,
      email: f.email.trim() || null,
      contactName: f.contactName.trim() || null,
      categories: f.categories.split(',').map((category) => category.trim()).filter(Boolean),
      notes: f.notes.trim() || null,
    };
  });

  protected readonly errors = computed<Record<string, string | undefined>>(() => {
    const result: Record<string, string> = {};
    if (this.submitted()) {
      for (const error of validateSupplierInput(this.request()) as SupplierFieldError[]) result[error.field] = FIELD_ERRORS[`${error.field}.${error.error}`] ?? 'Revisa este dato.';
    }
    return { ...result, ...this.serverErrors() };
  });

  protected readonly preview = computed(() => {
    const request = this.request();
    const days = Number.isFinite(request.paymentTermDays) ? request.paymentTermDays : 0;
    return {
      name: request.name.trim() || 'Nombre del proveedor',
      identification: identificationOf({ nit: request.nit || null }),
      currency: CURRENCY_LABELS[this.currency()],
      term: supplierTermLabel({ days, advancePercent: request.advancePercent ?? null }),
      // a supplier that is being created has no purchases yet
      balance: formatMoney('0.00', this.currency()),
      country: this.countries().find((country) => country.id === request.countryId)?.name ?? null,
    };
  });

  constructor() {
    this.api.countries().subscribe({ next: (countries) => this.countries.set(countries), error: () => this.countries.set([]) });
    if (this.supplierId) this.load(this.supplierId);
    // typing a NIT again discards what the SIN answered about the old one
    effect(() => {
      this.nitText();
      untracked(() => this.nitCheck.set({ state: 'idle', text: '' }));
    });
  }

  protected load(id: string) {
    this.loading.set(true);
    this.loadFailed.set('');
    this.api.detail(id).subscribe({
      next: (supplier) => {
        this.form.set(this.fromDetail(supplier));
        this.loading.set(false);
      },
      error: (err) => {
        const problem = problemOf(err);
        if (problem.status === 403) this.forbidden.set(true);
        else this.loadFailed.set(purchasingMessage(problem));
        this.loading.set(false);
      },
    });
  }

  private fromDetail(supplier: SupplierDetail): FormValue {
    return {
      origin: supplier.origin,
      name: supplier.name,
      nit: supplier.nit ?? '',
      countryId: supplier.country?.id ?? null,
      paymentTermDays: String(supplier.paymentTermDays),
      advancePercent: supplier.advancePercent === null ? '' : String(Number(supplier.advancePercent)),
      address: supplier.address ?? '',
      phone: supplier.phone ?? '',
      email: supplier.email ?? '',
      contactName: supplier.contactName ?? '',
      categories: supplier.categories.join(', '),
      notes: supplier.notes ?? '',
    };
  }

  protected set<K extends keyof FormValue>(key: K, value: FormValue[K]) {
    this.form.update((current) => ({ ...current, [key]: value }));
    this.serverErrors.update((errors) => Object.fromEntries(Object.entries(errors).filter(([field]) => field !== key)));
  }

  /** Switching the origin keeps what is common (name, address, contacts) and resets what only one origin has. */
  protected setOrigin(value: unknown) {
    if (value !== 'DOMESTIC' && value !== 'FOREIGN') return;
    this.form.update((current) => ({ ...EMPTY(value), name: current.name, address: current.address, phone: current.phone, email: current.email, contactName: current.contactName, categories: current.categories, notes: current.notes }));
    this.serverErrors.set({});
  }

  /** "Verificar con el SIAT": asks the SIN about the NIT typed, without saving. */
  protected checkNit() {
    const nit = this.form().nit.trim();
    if (!nit) {
      this.nitCheck.set({ state: 'invalid', text: FIELD_ERRORS['nit.REQUIRED'] });
      return;
    }
    this.nitCheck.set({ state: 'checking', text: 'Consultando al SIAT…' });
    this.api.checkNit(nit).subscribe({
      next: (result) =>
        this.nitCheck.set(
          result.nitStatus === 'VERIFIED'
            ? { state: 'verified', text: 'El SIAT reconoce este NIT.' }
            : { state: 'observed', text: result.messages[0] ?? 'El SIAT no reconoce este NIT. Puedes guardar el proveedor: quedará como NIT observado.' },
        ),
      error: (err) => {
        const problem = problemOf(err);
        this.nitCheck.set({ state: problem.code === 'SIAT_UNAVAILABLE' ? 'unavailable' : 'invalid', text: purchasingMessage(problem) });
      },
    });
  }

  protected save(another = false) {
    this.submitted.set(true);
    if (this.saving() || validateSupplierInput(this.request()).length > 0) return;
    this.saving.set(true);
    const request = this.request();
    const call = this.supplierId ? this.api.update(this.supplierId, request) : this.api.create(request);
    call.subscribe({
      next: (supplier) => {
        this.saving.set(false);
        if (this.supplierId) {
          this.toast.success(`Proveedor ${supplier.code} actualizado`);
          void this.router.navigate(['/purchasing/suppliers', supplier.id]);
        } else if (another) {
          this.toast.success(`Proveedor ${supplier.code} creado`);
          // ready for the next one: the origin is kept, the rest is cleared
          this.form.set(EMPTY(this.origin()));
          this.submitted.set(false);
          this.serverErrors.set({});
          this.nitCheck.set({ state: 'idle', text: '' });
        } else {
          this.toast.success(`Proveedor ${supplier.code} creado`);
          void this.router.navigate(['/purchasing/suppliers', supplier.id]);
        }
      },
      error: (err) => {
        this.saving.set(false);
        const problem = problemOf(err);
        const message = purchasingMessage(problem);
        if (problem.code === 'SUPPLIER_NIT_DUPLICATE' || problem.code === 'SUPPLIER_NIT_REQUIRED' || problem.code === 'SUPPLIER_NIT_INVALID') this.serverErrors.set({ nit: message });
        else if (problem.code === 'COUNTRY_NOT_FOUND') this.serverErrors.set({ countryId: message });
        else this.toast.danger(message);
      },
    });
  }

  protected cancel() {
    void this.router.navigate(this.supplierId ? ['/purchasing/suppliers', this.supplierId] : ['/purchasing/suppliers']);
  }
}
