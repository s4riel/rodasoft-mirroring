import { ChangeDetectionStrategy, Component, computed, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import {
  Decimal,
  IMPORT_COST_CONCEPT_MAX,
  IMPORT_CUSTOMS_AGENT_MAX,
  IMPORT_DUI_MAX,
  importCostLines,
  validateImportCosts,
  type Currency,
  type ImportCostInput,
  type ImportCostType,
  type ImportFileDetail,
} from '@rodasoft/domain';
import {
  ButtonComponent,
  EmptyStateIllustratedComponent,
  FieldComponent,
  IconComponent,
  InputDirective,
  NoteComponent,
  NumericInputDirective,
  PageHeaderComponent,
  SelectComponent,
  SkeletonComponent,
  ToastOutletComponent,
  ToastService,
} from '@rodasoft/ui';
import type { SelectOption } from '@rodasoft/ui';
import { problemOf } from '../../../core/api-error';
import { CURRENCY_OPTIONS, formatMoney, IMPORT_EXPENSE_OPTIONS, percentText, purchasingMessage } from '../purchasing-format';
import { ImportsApi } from './imports-api.service';

type LoadState = 'loading' | 'ready' | 'forbidden' | 'error';

/** A cost line of the editor: what was typed, so a half-typed number never breaks the screen. */
interface EditorCost {
  key: number;
  type: ImportCostType;
  concept: string;
  currency: Currency;
  amount: string;
  exchangeRate: string;
}

let nextKey = 0;

/**
 * CO-15 · Import costs: DUI, customs agent and rate (required), and the expenses (type, concept, currency, amount and rate; Bs at 1,00).
 * Each line shows its value in Bs, and the totals show the FOB, the expenses and what they are over the FOB (Bs 10.347,32 over
 * Bs 43.152,00 is 23,98 %). "Guardar costos" is idempotent; "Calcular prorrateo" saves and goes to CO-16.
 */
@Component({
  selector: 'rs-import-costs-page',
  imports: [
    ButtonComponent,
    EmptyStateIllustratedComponent,
    FieldComponent,
    IconComponent,
    InputDirective,
    NoteComponent,
    NumericInputDirective,
    PageHeaderComponent,
    SelectComponent,
    SkeletonComponent,
    ToastOutletComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './import-costs.page.html',
  styleUrl: './import-costs.page.scss',
})
export class ImportCostsPage {
  private readonly api = inject(ImportsApi);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly toast = inject(ToastService);
  private readonly destroyRef = inject(DestroyRef);

  private readonly id = this.route.snapshot.paramMap.get('id') ?? '';

  protected readonly duiMax = IMPORT_DUI_MAX;
  protected readonly agentMax = IMPORT_CUSTOMS_AGENT_MAX;
  protected readonly conceptMax = IMPORT_COST_CONCEPT_MAX;
  protected readonly typeOptions: SelectOption[] = IMPORT_EXPENSE_OPTIONS;
  protected readonly currencyOptions: SelectOption[] = CURRENCY_OPTIONS;
  protected readonly state = signal<LoadState>('loading');
  protected readonly errorMessage = signal('');
  protected readonly file = signal<ImportFileDetail | null>(null);

  protected readonly dui = signal('');
  protected readonly customsAgent = signal('');
  protected readonly exchangeRate = signal('');
  protected readonly costs = signal<EditorCost[]>([]);
  protected readonly submitted = signal(false);
  protected readonly saving = signal(false);
  protected readonly submitError = signal<string | null>(null);

  protected readonly breadcrumbs = computed(() => [
    { label: 'Inicio', link: '/' },
    { label: 'Compras', link: '/purchasing' },
    { label: 'Importaciones', link: '/purchasing/imports' },
    { label: this.file()?.number ?? 'Expediente', link: `/purchasing/imports/${this.id}` },
    { label: 'Costos' },
  ]);

  /** The lines as the domain reads them; a line that is not a number yet counts as 0 in the totals. */
  private readonly inputs = computed<ImportCostInput[]>(() =>
    this.costs().map((cost) => ({ type: cost.type, concept: cost.concept, currency: cost.currency, amount: this.clean(cost.amount), exchangeRate: this.rateOf(cost) })),
  );
  protected readonly summary = computed(() => {
    const file = this.file();
    if (!file) return null;
    const valid = this.inputs().filter((cost) => /^\d{1,12}(\.\d{1,2})?$/.test(cost.amount) && /^\d{1,6}(\.\d{1,4})?$/.test(cost.exchangeRate));
    return importCostLines({ fob: { currency: file.currency, amount: file.fobTotal, exchangeRate: this.clean(this.exchangeRate()) || file.exchangeRate }, expenses: valid });
  });
  protected readonly errors = computed<Record<string, string>>(() => {
    if (!this.submitted()) return {};
    const out: Record<string, string> = {};
    for (const error of validateImportCosts({ dui: this.dui(), customsAgent: this.customsAgent(), exchangeRate: this.clean(this.exchangeRate()), costs: this.inputs() })) {
      if (error.field === 'dui') out['dui'] = 'Escribe el DUI.';
      if (error.field === 'customsAgent') out['customsAgent'] = 'Escribe el agente aduanero.';
      if (error.field === 'exchangeRate') out['exchangeRate'] = 'Escribe un tipo de cambio mayor que cero.';
      if (error.field === 'cost') out[`cost-${error.index}`] = 'Revisa el concepto, el monto (mayor que cero) y el tipo de cambio (1,00 en bolivianos).';
    }
    return out;
  });

  constructor() {
    this.load();
  }

  protected load() {
    this.state.set('loading');
    this.api
      .detail(this.id)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (file) => {
          this.file.set(file);
          this.dui.set(file.dui ?? '');
          this.customsAgent.set(file.customsAgent ?? '');
          this.exchangeRate.set(file.exchangeRate);
          this.costs.set(file.costs.filter((cost) => cost.type !== 'FOB').map((cost) => ({ key: nextKey++, type: cost.type, concept: cost.concept, currency: cost.currency, amount: cost.amount, exchangeRate: cost.exchangeRate })));
          this.state.set('ready');
        },
        error: (err: unknown) => {
          const problem = problemOf(err);
          this.errorMessage.set(purchasingMessage(problem));
          this.state.set(problem.status === 403 ? 'forbidden' : 'error');
        },
      });
  }

  protected add() {
    const file = this.file();
    this.costs.update((current) => [...current, { key: nextKey++, type: 'FREIGHT', concept: '', currency: file?.currency ?? 'USD', amount: '', exchangeRate: file?.currency === 'BOB' ? '1.0000' : (this.clean(this.exchangeRate()) || file?.exchangeRate || '1.0000') }]);
  }

  protected remove(key: number) {
    this.costs.update((current) => current.filter((cost) => cost.key !== key));
  }

  protected setCost(key: number, field: 'concept' | 'amount' | 'exchangeRate', value: string) {
    this.costs.update((current) => current.map((cost) => (cost.key === key ? { ...cost, [field]: value } : cost)));
    this.submitError.set(null);
  }

  protected setType(key: number, value: unknown) {
    const type = IMPORT_EXPENSE_OPTIONS.find((option) => option.value === value)?.value as ImportCostType | undefined;
    if (type) this.costs.update((current) => current.map((cost) => (cost.key === key ? { ...cost, type } : cost)));
  }

  /** A Bs cost always has rate 1,00: picking Bs sets it, picking USD offers the rate of the file. */
  protected setCurrency(key: number, value: unknown) {
    if (value !== 'BOB' && value !== 'USD') return;
    this.costs.update((current) =>
      current.map((cost) => (cost.key === key ? { ...cost, currency: value, exchangeRate: value === 'BOB' ? '1.0000' : this.clean(this.exchangeRate()) || this.file()?.exchangeRate || '1.0000' } : cost)),
    );
  }

  /** The Bs of a line, as it is typed. */
  protected bobOf(cost: EditorCost): string {
    const amount = this.clean(cost.amount);
    const rate = this.rateOf(cost);
    if (!/^\d{1,12}(\.\d{1,2})?$/.test(amount) || !/^\d{1,6}(\.\d{1,4})?$/.test(rate)) return '—';
    return formatMoney(Decimal.of(amount).mul(Decimal.of(rate, 4), 2).toString(), 'BOB');
  }

  protected fobText(): string {
    return formatMoney(this.summary()?.fobBob ?? '0.00', 'BOB');
  }

  protected expensesText(): string {
    return formatMoney(this.summary()?.expensesBob ?? '0.00', 'BOB');
  }

  protected totalText(): string {
    return formatMoney(this.summary()?.totalBob ?? '0.00', 'BOB');
  }

  protected percent(): string {
    return percentText(this.summary()?.expensesOverFob ?? '0');
  }

  protected cancel() {
    void this.router.navigate(['/purchasing/imports', this.id]);
  }

  /** "Guardar costos"; with `goToApportionment` ("Calcular prorrateo") it continues to CO-16 once saved. */
  protected save(goToApportionment: boolean) {
    const file = this.file();
    if (!file || this.saving()) return;
    this.submitted.set(true);
    if (Object.keys(this.errors()).length > 0) return;
    this.saving.set(true);
    this.submitError.set(null);
    this.api
      .saveCosts(this.id, {
        dui: this.dui().trim(),
        customsAgent: this.customsAgent().trim(),
        exchangeRate: this.clean(this.exchangeRate()),
        costs: this.inputs().map((cost) => ({ ...cost, concept: cost.concept.trim() })),
        expectedUpdatedAt: file.updatedAt,
      })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (saved) => {
          this.saving.set(false);
          this.file.set(saved);
          this.toast.success('Costos guardados');
          void this.router.navigate(goToApportionment ? ['/purchasing/imports', this.id, 'apportionment'] : ['/purchasing/imports', this.id]);
        },
        error: (err: unknown) => {
          this.saving.set(false);
          this.submitError.set(purchasingMessage(problemOf(err)));
        },
      });
  }

  private clean(value: string): string {
    return value.replace(',', '.').trim();
  }

  private rateOf(cost: EditorCost): string {
    return cost.currency === 'BOB' && this.clean(cost.exchangeRate) === '' ? '1.0000' : this.clean(cost.exchangeRate);
  }
}
