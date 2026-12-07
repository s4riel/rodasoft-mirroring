import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { EffectiveExchangeRate, ExchangeRateItem, TaxesInfo } from '@rodasoft/domain';
import {
  ButtonComponent,
  CanDirective,
  DocTableColumn,
  DocTableComponent,
  DocTableRow,
  EmptyStateIllustratedComponent,
  FieldComponent,
  IconComponent,
  InputDirective,
  KpiCardComponent,
  ModalComponent,
  NoteComponent,
  NumericInputDirective,
  PageHeaderComponent,
  SkeletonComponent,
  ToastService,
} from '@rodasoft/ui';
import { problemOf } from '../../../core/api-error';
import { SettingsApi } from '../settings-api.service';
import { formatDay, formatRate, settingsMessage, today } from '../settings-format';

const COLUMNS: DocTableColumn[] = [
  { key: 'date', label: 'Fecha', width: 'var(--size-filter)' },
  { key: 'rate', label: 'Bs por USD', type: 'number', width: 'var(--size-card-sm)' },
  { key: 'by', label: 'Registrado por' },
];

/**
 * HU-CFG-03 · Taxes and currencies. IVA is set by law and IT lives in the accounting settings, so both are shown; the exchange rate is the one of
 * Accounting (HU-CON-09) and the purchases, sales and the books read it from here.
 */
@Component({
  selector: 'rs-settings-taxes-page',
  imports: [
    ButtonComponent,
    CanDirective,
    DocTableComponent,
    EmptyStateIllustratedComponent,
    FieldComponent,
    IconComponent,
    InputDirective,
    KpiCardComponent,
    ModalComponent,
    NoteComponent,
    NumericInputDirective,
    PageHeaderComponent,
    RouterLink,
    SkeletonComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './taxes.page.html',
  styleUrl: '../settings-list.scss',
})
export class TaxesPage {
  private readonly api = inject(SettingsApi);
  private readonly toast = inject(ToastService);

  protected readonly breadcrumbs = [{ label: 'Inicio', link: '/' }, { label: 'Configuración', link: '/settings' }, { label: 'Impuestos y monedas' }];
  protected readonly columns = COLUMNS;
  protected readonly skeletonRows = Array.from({ length: 3 }, (_, i) => i);
  protected readonly state = signal<'loading' | 'ready' | 'error' | 'forbidden'>('loading');
  protected readonly errorMessage = signal('');
  protected readonly info = signal<TaxesInfo | null>(null);
  protected readonly rates = signal<readonly ExchangeRateItem[]>([]);
  protected readonly effective = signal<EffectiveExchangeRate | null>(null);

  protected readonly formOpen = signal(false);
  protected readonly date = signal(today());
  protected readonly rate = signal('');
  protected readonly submitted = signal(false);
  protected readonly saving = signal(false);
  protected readonly submitError = signal<string | null>(null);
  protected readonly maxDate = today();

  protected readonly rateError = computed(() => {
    if (!this.submitted()) return '';
    const value = Number(this.rate().replace(',', '.'));
    return !this.rate().trim() || !Number.isFinite(value) || value <= 0 ? 'Escribe un tipo de cambio mayor que cero.' : '';
  });
  protected readonly dateError = computed(() => (this.submitted() && !this.date() ? 'Elige la fecha.' : ''));

  protected readonly effectiveValue = computed(() => {
    const effective = this.effective();
    return effective ? `Bs ${formatRate(effective.rate)}` : '—';
  });
  protected readonly effectiveNote = computed(() => {
    const effective = this.effective();
    if (!effective) return '';
    return effective.source === 'RATE' ? `Del ${formatDay(effective.rateDate)}` : 'Del parámetro de la empresa (aún no registras uno)';
  });
  protected readonly rows = computed<DocTableRow[]>(() =>
    this.rates().map((rate) => ({
      id: rate.date,
      label: formatDay(rate.date),
      cells: { date: formatDay(rate.date), rate: formatRate(rate.rate), by: rate.createdByName ?? '—' },
    })),
  );

  constructor() {
    this.reload();
    effect(() => {
      if (!this.formOpen()) return;
      untracked(() => {
        this.date.set(today());
        this.rate.set('');
        this.submitted.set(false);
        this.saving.set(false);
        this.submitError.set(null);
      });
    });
  }

  protected reload() {
    this.state.set('loading');
    this.api.taxes().subscribe({
      next: (info) => {
        this.info.set(info);
        this.api.exchangeRates().subscribe({
          next: (rates) => {
            this.rates.set(rates);
            this.api.effectiveRate().subscribe({
              next: (effective) => {
                this.effective.set(effective);
                this.state.set('ready');
              },
              error: (err: unknown) => this.fail(err),
            });
          },
          error: (err: unknown) => this.fail(err),
        });
      },
      error: (err: unknown) => this.fail(err),
    });
  }

  private fail(err: unknown) {
    const problem = problemOf(err);
    this.errorMessage.set(settingsMessage(problem));
    this.state.set(problem.status === 403 ? 'forbidden' : 'error');
  }

  protected submit() {
    if (this.saving()) return;
    this.submitted.set(true);
    if (this.rateError() || this.dateError()) return;
    this.saving.set(true);
    this.submitError.set(null);
    // the server takes a decimal string with a dot
    this.api.setExchangeRate(this.date(), this.rate().trim().replace(',', '.')).subscribe({
      next: () => {
        this.saving.set(false);
        this.formOpen.set(false);
        this.toast.success('Tipo de cambio registrado.');
        this.reload();
      },
      error: (err: unknown) => {
        this.saving.set(false);
        this.submitError.set(settingsMessage(problemOf(err)));
      },
    });
  }
}
