import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { isTaxForm, TAX_FORM_LABELS, TAX_ORDER_NUMBER_MAX, TAX_REOPEN_REASON_MAX, TAX_REOPEN_REASON_MIN, type IueAdjustment, type TaxForm, type TaxReturnContext, type TaxReturnDetail } from '@rodasoft/domain';
import {
  ButtonComponent,
  CanDirective,
  EmptyStateIllustratedComponent,
  FieldComponent,
  InputDirective,
  ModalComponent,
  MoneyInputComponent,
  NoteComponent,
  PageHeaderComponent,
  SelectComponent,
  SkeletonComponent,
  StatusPillComponent,
  TextareaDirective,
  ToastService,
  type SelectOption,
} from '@rodasoft/ui';
import { problemOf } from '../../../core/api-error';
import { accountingMessage, formatDay, today } from '../accounting-format';
import { TaxesApi } from './taxes-api.service';
import { BLOCKER_TEXT, bs, entryLink, FIGURE_LABELS, periodText, returnPill, WARNING_TEXT } from './taxes-format';

type LoadState = 'loading' | 'ready' | 'error' | 'forbidden' | 'unknown';

/** Figures shown as money; the others (rates, counts) are shown as they come. */
const PLAIN_FIGURES = new Set(['itRatePercent', 'ratePercent', 'vouchers']);

/** CN-41 · One tax return (HU-CON-25, 26): its figures, what blocks it, and the file, pay, reopen and provision actions. */
@Component({
  selector: 'rs-tax-return-page',
  imports: [
    ButtonComponent,
    CanDirective,
    EmptyStateIllustratedComponent,
    FieldComponent,
    FormsModule,
    InputDirective,
    ModalComponent,
    MoneyInputComponent,
    NoteComponent,
    PageHeaderComponent,
    RouterLink,
    SelectComponent,
    SkeletonComponent,
    StatusPillComponent,
    TextareaDirective,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './tax-return.page.html',
  styleUrl: './taxes.scss',
})
export class TaxReturnPage {
  private readonly api = inject(TaxesApi);
  private readonly toast = inject(ToastService);
  private readonly params = inject(ActivatedRoute).snapshot.paramMap;

  protected readonly formParam = this.params.get('form') ?? '';
  protected readonly period = this.params.get('period') ?? '';
  protected readonly form = isTaxForm(this.formParam) ? (this.formParam as TaxForm) : null;
  protected readonly title = this.form ? `${TAX_FORM_LABELS[this.form]} · ${periodText(this.form, this.period)}` : 'Declaración';
  protected readonly breadcrumbs = [{ label: 'Inicio', link: '/' }, { label: 'Contabilidad', link: '/accounting' }, { label: 'Impuestos', link: '/accounting/taxes' }, { label: this.title }];
  protected readonly skeletonRows = Array.from({ length: 4 }, (_, i) => i);
  protected readonly reasonMin = TAX_REOPEN_REASON_MIN;
  protected readonly reasonMax = TAX_REOPEN_REASON_MAX;
  protected readonly orderMax = TAX_ORDER_NUMBER_MAX;
  protected readonly bs = bs;
  protected readonly formatDay = formatDay;
  protected readonly entryLink = entryLink;
  protected readonly blockerText = BLOCKER_TEXT;
  protected readonly warningText = WARNING_TEXT;

  protected readonly state = signal<LoadState>(this.form && isValidPeriod(this.form, this.period) ? 'loading' : 'unknown');
  protected readonly errorMessage = signal('');
  protected readonly detail = signal<TaxReturnDetail | null>(null);
  protected readonly pill = computed(() => (this.detail() ? returnPill(this.detail()!.status) : null));
  protected readonly figures = computed(() =>
    Object.entries(this.detail()?.figures ?? {})
      .filter(([key]) => key in FIGURE_LABELS)
      .map(([key, value]) => ({ key, label: FIGURE_LABELS[key] as string, value: PLAIN_FIGURES.has(key) ? value : bs(value) })),
  );

  // the adjustments of the IUE and the typed amount of the F-608 (a draft only)
  protected readonly adjustments = signal<IueAdjustment[]>([]);
  protected readonly manualAmount = signal('');
  protected readonly saving = signal(false);
  protected readonly saveError = signal<string | null>(null);

  // the dialogs
  protected readonly fileOpen = signal(false);
  protected readonly orderNumber = signal('');
  protected readonly fileDate = signal(today());
  protected readonly payOpen = signal(false);
  protected readonly payDate = signal(today());
  protected readonly accountId = signal('');
  protected readonly context = signal<TaxReturnContext | null>(null);
  protected readonly reopenOpen = signal(false);
  protected readonly reason = signal('');
  protected readonly provisionOpen = signal(false);
  protected readonly working = signal(false);
  protected readonly actionError = signal<string | null>(null);

  protected readonly accountOptions = computed<SelectOption<string>[]>(() => (this.context()?.paymentAccounts ?? []).map((account) => ({ value: account.id, label: `${account.name} · ${account.bankName}` })));
  protected readonly canFileNow = computed(() => this.orderNumber().trim().length > 0 && /^\d{4}-\d{2}-\d{2}$/.test(this.fileDate()));
  protected readonly canPayNow = computed(() => this.accountId() !== '' && /^\d{4}-\d{2}-\d{2}$/.test(this.payDate()));
  protected readonly canReopenNow = computed(() => this.reason().trim().length >= TAX_REOPEN_REASON_MIN);
  protected readonly isF500 = this.form === 'F500';
  protected readonly isF608 = this.form === 'F608';

  constructor() {
    if (this.state() === 'loading') this.load();
  }

  protected load() {
    if (!this.form) return;
    this.state.set('loading');
    this.api.taxReturn(this.form, this.period).subscribe({
      next: (detail) => this.show(detail),
      error: (err: unknown) => {
        const problem = problemOf(err);
        this.errorMessage.set(accountingMessage(problem));
        this.state.set(problem.status === 403 ? 'forbidden' : 'error');
      },
    });
  }

  private show(detail: TaxReturnDetail) {
    this.detail.set(detail);
    this.adjustments.set(detail.adjustments.map((item) => ({ ...item })));
    this.manualAmount.set(detail.figures['amount'] ?? '');
    this.state.set('ready');
  }

  // ── draft edits ──

  protected addAdjustment() {
    this.adjustments.update((items) => [...items, { description: '', amount: '0.00' }]);
  }
  protected removeAdjustment(index: number) {
    this.adjustments.update((items) => items.filter((_, i) => i !== index));
  }
  protected setAdjustment(index: number, field: 'description' | 'amount', value: string) {
    this.adjustments.update((items) => items.map((item, i) => (i === index ? { ...item, [field]: value } : item)));
  }

  protected save() {
    if (!this.form || this.saving()) return;
    this.saving.set(true);
    this.saveError.set(null);
    const body = this.isF608 ? { manualAmount: this.manualAmount() || '0.00' } : { adjustments: this.adjustments().filter((item) => item.description.trim() !== '') };
    this.api.update(this.form, this.period, body).subscribe({
      next: (detail) => {
        this.saving.set(false);
        this.show(detail);
        this.toast.success('Se guardó la declaración.');
      },
      error: (err: unknown) => {
        this.saving.set(false);
        this.saveError.set(accountingMessage(problemOf(err)));
      },
    });
  }

  // ── actions ──

  protected askFile() {
    this.orderNumber.set('');
    this.fileDate.set(today());
    this.actionError.set(null);
    this.fileOpen.set(true);
  }

  protected confirmFile() {
    const detail = this.detail();
    if (!this.form || !detail || !this.canFileNow() || this.working()) return;
    this.run(this.api.file(this.form, this.period, { orderNumber: this.orderNumber().trim(), date: this.fileDate(), ...(detail.updatedAt ? { expectedUpdatedAt: detail.updatedAt } : {}) }), this.fileOpen, 'La declaración quedó presentada.');
  }

  protected askPay() {
    this.payDate.set(today());
    this.accountId.set('');
    this.actionError.set(null);
    this.payOpen.set(true);
    if (!this.context()) this.api.context().subscribe({ next: (context) => this.context.set(context), error: (err: unknown) => this.actionError.set(accountingMessage(problemOf(err))) });
  }

  protected confirmPay() {
    const detail = this.detail();
    if (!this.form || !detail || !this.canPayNow() || this.working()) return;
    this.run(
      this.api.pay(this.form, this.period, { date: this.payDate(), amount: detail.amountToPay, paymentAccountId: this.accountId(), ...(detail.updatedAt ? { expectedUpdatedAt: detail.updatedAt } : {}) }),
      this.payOpen,
      'Se registró el pago.',
    );
  }

  protected askReopen() {
    this.reason.set('');
    this.actionError.set(null);
    this.reopenOpen.set(true);
  }

  protected confirmReopen() {
    const detail = this.detail();
    if (!this.form || !detail || !this.canReopenNow() || this.working()) return;
    this.run(this.api.reopen(this.form, this.period, { reason: this.reason().trim(), ...(detail.updatedAt ? { expectedUpdatedAt: detail.updatedAt } : {}) }), this.reopenOpen, 'La declaración volvió a borrador.');
  }

  protected askProvision() {
    this.actionError.set(null);
    this.provisionOpen.set(true);
  }

  protected confirmProvision() {
    if (this.working()) return;
    this.run(this.api.provision(this.period), this.provisionOpen, 'Se generó la provisión del IUE.');
  }

  private run(call: ReturnType<TaxesApi['file']>, dialog: { set(open: boolean): void }, success: string) {
    this.working.set(true);
    this.actionError.set(null);
    call.subscribe({
      next: (detail) => {
        this.working.set(false);
        dialog.set(false);
        this.show(detail);
        this.toast.success(success);
      },
      error: (err: unknown) => {
        this.working.set(false);
        this.actionError.set(accountingMessage(problemOf(err)));
      },
    });
  }
}

function isValidPeriod(form: TaxForm, period: string): boolean {
  return form === 'F500' ? /^\d{4}$/.test(period) : /^\d{4}-(0[1-9]|1[0-2])$/.test(period);
}
