import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { customerDiscountInputValid, type CreditMode, type CrmCustomerDetail, type CrmOptions, type CustomerDiscountType } from '@rodasoft/domain';
import {
  ButtonComponent,
  FieldComponent,
  FilterChipComponent,
  InputDirective,
  NoteComponent,
  PageHeaderComponent,
  SelectComponent,
  SkeletonComponent,
  TextareaDirective,
  ToastOutletComponent,
  ToastService,
} from '@rodasoft/ui';
import { problemOf } from '../../../core/api-error';
import { CrmApi } from '../crm-api.service';
import { addDays, crmMessage, discountText, termText, todayLaPaz } from '../crm-format';

/**
 * CR-03b · "Plazo y descuento" (HU-CRM-05): Management edits the term (Contado, the days of the company or a "Fecha personalizada") and the discount
 * of a customer directly, with a required "Motivo del cambio". The preview shows the current value and the new one. There is no amount limit
 * (decision #53) and no approval step: the change is audited with before, after and the reason.
 */
@Component({
  selector: 'rs-crm-credit-form-page',
  imports: [ButtonComponent, FieldComponent, FilterChipComponent, InputDirective, NoteComponent, PageHeaderComponent, SelectComponent, SkeletonComponent, TextareaDirective, ToastOutletComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './credit-form.page.html',
  styleUrl: '../crm-form.scss',
})
export class CrmCreditFormPage {
  private readonly api = inject(CrmApi);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly toast = inject(ToastService);

  protected readonly customerId = this.route.snapshot.paramMap.get('id') as string;
  protected readonly customer = signal<CrmCustomerDetail | null>(null);
  protected readonly options = signal<CrmOptions | null>(null);
  protected readonly loading = signal(true);
  protected readonly loadFailed = signal('');
  protected readonly saving = signal(false);
  protected readonly submitted = signal(false);
  protected readonly submitError = signal<string | null>(null);

  protected readonly mode = signal<CreditMode>('CASH');
  protected readonly termDays = signal<number | null>(null);
  protected readonly until = signal('');
  protected readonly discountType = signal<CustomerDiscountType>('NONE');
  protected readonly discountValue = signal('0');
  protected readonly reason = signal('');

  protected readonly days = computed(() => this.options()?.creditTermDays ?? [5, 15, 30]);
  protected readonly minUntil = computed(() => addDays(todayLaPaz(), 1));
  protected readonly breadcrumbs = computed(() => [
    { label: 'Inicio', link: '/' },
    { label: 'CRM', link: '/crm' },
    { label: 'Créditos', link: '/crm/credits' },
    { label: this.customer()?.name ?? 'Plazo y descuento' },
  ]);

  protected readonly current = computed(() => {
    const customer = this.customer();
    if (!customer) return { term: '—', discount: '—' };
    const term = customer.creditUntil ? { kind: 'UNTIL' as const, day: customer.creditUntil } : customer.creditEnabled ? { kind: 'DAYS' as const, days: customer.creditTermDays ?? 0 } : { kind: 'CASH' as const };
    return { term: termText(term), discount: discountText(customer.discount) };
  });
  protected readonly next = computed(() => {
    const term = this.mode() === 'CASH' ? { kind: 'CASH' as const } : this.mode() === 'UNTIL' ? { kind: 'UNTIL' as const, day: this.until() } : { kind: 'DAYS' as const, days: this.termDays() ?? 0 };
    return { term: term.kind === 'UNTIL' && !term.day ? 'Fecha personalizada' : termText(term), discount: discountText({ type: this.discountType(), value: this.discountValue() }) };
  });

  protected readonly errors = computed<Record<string, string>>(() => {
    if (!this.submitted()) return {};
    const errors: Record<string, string> = {};
    if (this.mode() === 'DAYS' && !this.termDays()) errors['term'] = 'Elige el plazo.';
    if (this.mode() === 'UNTIL' && (!this.until() || this.until() < this.minUntil())) errors['until'] = 'Elige una fecha posterior a hoy.';
    if (this.discountType() !== 'NONE' && !customerDiscountInputValid(this.discountType(), this.discountValue())) errors['discount'] = 'Escribe un descuento válido.';
    if (!this.reason().trim()) errors['reason'] = 'Escribe el motivo del cambio.';
    return errors;
  });

  constructor() {
    this.api.options().subscribe({ next: (options) => this.options.set(options), error: () => undefined });
    this.load();
  }

  protected load() {
    this.loading.set(true);
    this.loadFailed.set('');
    this.api.customer(this.customerId).subscribe({
      next: (customer) => {
        this.customer.set(customer);
        this.mode.set(customer.creditUntil ? 'UNTIL' : customer.creditEnabled ? 'DAYS' : 'CASH');
        this.termDays.set(customer.creditTermDays);
        this.until.set(customer.creditUntil ?? '');
        this.discountType.set(customer.discount.type);
        this.discountValue.set(customer.discount.value);
        this.loading.set(false);
      },
      error: (err: unknown) => {
        this.loading.set(false);
        this.loadFailed.set(crmMessage(problemOf(err)));
      },
    });
  }

  protected setMode(mode: CreditMode) {
    this.mode.set(mode);
    if (mode === 'DAYS' && !this.termDays()) this.termDays.set(this.days()[0] ?? 30);
  }

  protected setDays(days: number) {
    this.mode.set('DAYS');
    this.termDays.set(days);
  }

  protected setDiscountType(type: unknown) {
    const value = type === 'PERCENT' || type === 'AMOUNT' ? type : 'NONE';
    this.discountType.set(value);
    this.discountValue.set(value === 'NONE' ? '0' : this.discountValue() === '0' ? '' : this.discountValue());
  }

  protected cancel() {
    void this.router.navigate(['/crm/customers', this.customerId]);
  }

  protected save() {
    if (this.saving()) return;
    this.submitted.set(true);
    this.submitError.set(null);
    if (Object.keys(this.errors()).length > 0) return;
    this.saving.set(true);
    this.api
      .setCredit(this.customerId, {
        mode: this.mode(),
        termDays: this.mode() === 'DAYS' ? this.termDays() : null,
        until: this.mode() === 'UNTIL' ? this.until() : null,
        discountType: this.discountType(),
        discountValue: this.discountType() === 'NONE' ? '0' : this.discountValue(),
        reason: this.reason().trim(),
      })
      .subscribe({
        next: () => {
          this.saving.set(false);
          this.toast.success('Plazo y descuento guardados.');
          void this.router.navigate(['/crm/customers', this.customerId]);
        },
        error: (err: unknown) => {
          this.saving.set(false);
          this.submitError.set(crmMessage(problemOf(err)));
        },
      });
  }
}
