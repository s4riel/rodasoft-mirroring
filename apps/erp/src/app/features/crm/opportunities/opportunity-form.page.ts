import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { isRealDay, type CrmOpenStage, type CrmOptions, type OpportunityDetail, type QuoteListItem, type SaveOpportunityInput } from '@rodasoft/domain';
import {
  ButtonComponent,
  FieldComponent,
  FilterChipComponent,
  InputDirective,
  NoteComponent,
  PageHeaderComponent,
  SelectComponent,
  SkeletonComponent,
  StatusPillComponent,
  ToastOutletComponent,
  ToastService,
} from '@rodasoft/ui';
import type { SelectOption } from '@rodasoft/ui';
import { problemOf } from '../../../core/api-error';
import { CrmApi } from '../crm-api.service';
import { addDays, crmMessage, formatBs, formatDay, STAGE_LABEL, todayLaPaz } from '../crm-format';

const OPEN_STAGES: CrmOpenStage[] = ['PROSPECT', 'QUOTED', 'NEGOTIATION'];

/**
 * CR-06 · New opportunity / Edit opportunity (HU-CRM-09): customer, linked quote, estimated value (Bs), expected close, stage and seller. Linking a quote
 * takes its total as the value and moves a prospect to "Cotizado". It also opens from a quote ("Crear oportunidad", `?quoteId=` and `?customerId=`).
 */
@Component({
  selector: 'rs-opportunity-form-page',
  imports: [ButtonComponent, FieldComponent, FilterChipComponent, InputDirective, NoteComponent, PageHeaderComponent, SelectComponent, SkeletonComponent, StatusPillComponent, ToastOutletComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './opportunity-form.page.html',
  styleUrl: '../crm-form.scss',
})
export class OpportunityFormPage {
  private readonly api = inject(CrmApi);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly toast = inject(ToastService);

  protected readonly opportunityId = this.route.snapshot.paramMap.get('id');
  protected readonly editing = this.opportunityId !== null;
  protected readonly stages = OPEN_STAGES;
  protected readonly stageLabel = STAGE_LABEL;
  protected readonly minDay = todayLaPaz();
  protected readonly breadcrumbs = [
    { label: 'Inicio', link: '/' },
    { label: 'CRM', link: '/crm' },
    { label: 'Oportunidades', link: '/crm/opportunities' },
    { label: this.editing ? 'Editar oportunidad' : 'Nueva oportunidad' },
  ];

  protected readonly customer = signal<string | null>(this.route.snapshot.queryParamMap.get('customerId'));
  protected readonly quote = signal<string | null>(this.route.snapshot.queryParamMap.get('quoteId'));
  protected readonly amount = signal('');
  protected readonly closeDate = signal(addDays(todayLaPaz(), 14));
  protected readonly stage = signal<CrmOpenStage>('PROSPECT');
  protected readonly owner = signal<string | null>(null);

  protected readonly options = signal<CrmOptions | null>(null);
  protected readonly customers = signal<SelectOption<string>[]>([]);
  protected readonly quotes = signal<QuoteListItem[]>([]);
  protected readonly loaded = signal<OpportunityDetail | null>(null);
  protected readonly loading = signal(this.editing);
  protected readonly loadFailed = signal('');
  protected readonly saving = signal(false);
  protected readonly submitted = signal(false);
  protected readonly submitError = signal<string | null>(null);
  protected readonly amountTouched = signal(false);

  protected readonly sellerOptions = computed<SelectOption<string>[]>(() => (this.options()?.sellers ?? []).map((seller) => ({ value: seller.id, label: seller.name })));
  protected readonly quoteOptions = computed<SelectOption<string>[]>(() => this.quotes().map((quote) => ({ value: quote.id, label: `${quote.number} · ${formatBs(quote.total)}` })));
  protected readonly customerName = computed(() => this.customers().find((option) => option.value === this.customer())?.label ?? this.loaded()?.customerName ?? '—');

  protected readonly errors = computed<Record<string, string>>(() => {
    if (!this.submitted()) return {};
    const errors: Record<string, string> = {};
    if (!this.customer()) errors['customer'] = 'Elige el cliente.';
    const amount = Number(this.amount().replace(',', '.'));
    if (!this.amount().trim() || !Number.isFinite(amount) || amount <= 0) errors['amount'] = 'Escribe un valor estimado mayor que cero.';
    if (!isRealDay(this.closeDate()) || (this.closeDate() < this.minDay && this.closeDate() !== this.loaded()?.expectedCloseDate)) errors['closeDate'] = 'Elige una fecha de cierre válida desde hoy.';
    return errors;
  });

  protected readonly preview = computed(() => ({
    number: this.loaded()?.number ?? 'OP-xxxx · nueva',
    customer: this.customerName(),
    amount: this.amount().trim() ? formatBs(this.amount().replace(',', '.')) : '—',
    close: formatDay(this.closeDate()),
    stage: STAGE_LABEL[this.stage()],
  }));

  constructor() {
    this.api.options().subscribe({ next: (options) => this.options.set(options), error: () => undefined });
    this.api.customers({ pageSize: 100 }).subscribe({
      next: (list) => this.customers.set(list.items.map((item) => ({ value: item.id, label: `${item.code} · ${item.name}` }))),
      error: () => undefined,
    });
    if (this.opportunityId) this.load(this.opportunityId);
    else this.afterCustomer();
  }

  protected load(id: string) {
    this.loading.set(true);
    this.loadFailed.set('');
    this.api.opportunity(id).subscribe({
      next: (opportunity) => {
        this.loaded.set(opportunity);
        this.customer.set(opportunity.customerId);
        this.quote.set(opportunity.quoteId);
        this.amount.set(opportunity.amount);
        this.amountTouched.set(true);
        this.closeDate.set(opportunity.expectedCloseDate);
        this.owner.set(opportunity.ownerId);
        this.stage.set(opportunity.stage === 'WON' || opportunity.stage === 'LOST' ? opportunity.lastOpenStage as CrmOpenStage : (opportunity.stage as CrmOpenStage));
        this.loading.set(false);
        this.afterCustomer();
      },
      error: (err: unknown) => {
        this.loading.set(false);
        this.loadFailed.set(crmMessage(problemOf(err)));
      },
    });
  }

  /** The quotes of the chosen customer; a quote that came in the URL fills the value. */
  private afterCustomer() {
    const customer = this.customer();
    this.quotes.set([]);
    if (!customer) return;
    this.api.quotesOf(customer).subscribe({
      next: (list) => {
        // the answer of a customer that is no longer the chosen one is dropped
        if (this.customer() !== customer) return;
        this.quotes.set(list.items);
        this.takeQuoteTotal();
      },
      error: () => this.quotes.set([]),
    });
  }

  protected setCustomer(value: unknown) {
    this.customer.set(value ? String(value) : null);
    this.quote.set(null);
    this.afterCustomer();
  }

  protected setQuote(value: unknown) {
    this.quote.set(value ? String(value) : null);
    this.amountTouched.set(false);
    this.takeQuoteTotal();
    // linking a quote moves a prospect to "Cotizado"
    if (this.quote() && this.stage() === 'PROSPECT') this.stage.set('QUOTED');
  }

  /** The value of the quote, unless the person already typed their own. */
  private takeQuoteTotal() {
    const quote = this.quotes().find((item) => item.id === this.quote());
    if (quote && !this.amountTouched()) this.amount.set(quote.total);
  }

  protected cancel() {
    void this.router.navigate(this.opportunityId ? ['/crm/opportunities', this.opportunityId] : ['/crm/opportunities']);
  }

  protected save() {
    if (this.saving()) return;
    this.submitted.set(true);
    this.submitError.set(null);
    if (Object.keys(this.errors()).length > 0) return;
    const body: SaveOpportunityInput = {
      customerId: this.customer() as string,
      quoteId: this.quote(),
      amount: this.amount().trim().replace(',', '.'),
      expectedCloseDate: this.closeDate(),
      stage: this.stage(),
      ...(this.owner() ? { ownerId: this.owner() as string } : {}),
      ...(this.loaded() ? { expectedUpdatedAt: this.loaded()?.updatedAt } : {}),
    };
    this.saving.set(true);
    const request = this.opportunityId ? this.api.updateOpportunity(this.opportunityId, body) : this.api.createOpportunity(body);
    request.subscribe({
      next: (saved) => {
        this.saving.set(false);
        this.toast.success(this.editing ? 'Oportunidad actualizada.' : `Oportunidad ${saved.number} creada.`);
        void this.router.navigate(['/crm/opportunities', saved.id]);
      },
      error: (err: unknown) => {
        this.saving.set(false);
        this.submitError.set(crmMessage(problemOf(err)));
      },
    });
  }
}
