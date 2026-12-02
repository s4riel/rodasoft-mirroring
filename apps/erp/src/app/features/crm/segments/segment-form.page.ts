import { ChangeDetectionStrategy, Component, computed, DestroyRef, effect, inject, signal, untracked } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { validateSegmentRules, type CrmOptions, type SaveSegmentInput, type SegmentPreview, type SegmentRules, type SegmentStatus } from '@rodasoft/domain';
import { ButtonComponent, FieldComponent, InputDirective, NoteComponent, PageHeaderComponent, SelectComponent, SkeletonComponent, StatusPillComponent, ToastOutletComponent, ToastService } from '@rodasoft/ui';
import type { SelectOption } from '@rodasoft/ui';
import { problemOf } from '../../../core/api-error';
import { CrmApi } from '../crm-api.service';
import { crmMessage, segmentRuleTexts, termOptions } from '../crm-format';

const PREVIEW_DEBOUNCE_MS = 300;

/** The credit term rule as one select value: nothing, `CASH`, `UNTIL` or a number of days. */
type TermChoice = string | null;

/**
 * CR-09b · New segment / Edit segment (HU-CRM-04): a name and the rules (sector, "Última compra hace más de (días)", "Descuento mínimo (%)", plazo de
 * crédito and the assigned seller). The preview counts "Clientes X de Y" as the rules change and lists them in words. "Guardar borrador" keeps it without
 * rules; "Guardar segmento" needs at least one.
 */
@Component({
  selector: 'rs-segment-form-page',
  imports: [ButtonComponent, FieldComponent, InputDirective, NoteComponent, PageHeaderComponent, SelectComponent, SkeletonComponent, StatusPillComponent, ToastOutletComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './segment-form.page.html',
  styleUrl: '../crm-form.scss',
})
export class SegmentFormPage {
  private readonly api = inject(CrmApi);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly toast = inject(ToastService);
  private readonly destroyRef = inject(DestroyRef);

  protected readonly segmentId = this.route.snapshot.paramMap.get('id');
  protected readonly editing = this.segmentId !== null;
  protected readonly breadcrumbs = [
    { label: 'Inicio', link: '/' },
    { label: 'CRM', link: '/crm' },
    { label: 'Segmentos', link: '/crm/segments' },
    { label: this.editing ? 'Editar segmento' : 'Nuevo segmento' },
  ];

  protected readonly name = signal('');
  protected readonly sectorId = signal<string | null>(null);
  protected readonly lastPurchaseDays = signal('');
  protected readonly minDiscount = signal('');
  protected readonly term = signal<TermChoice>(null);
  protected readonly sellerId = signal<string | null>(null);

  protected readonly options = signal<CrmOptions | null>(null);
  protected readonly code = signal<string | null>(null);
  protected readonly loading = signal(this.editing);
  protected readonly loadFailed = signal('');
  protected readonly saving = signal(false);
  protected readonly submitted = signal(false);
  protected readonly submitError = signal<string | null>(null);
  protected readonly preview = signal<SegmentPreview | null>(null);
  protected readonly previewFailed = signal(false);

  protected readonly sectorOptions = computed<SelectOption<string>[]>(() => (this.options()?.sectors ?? []).map((sector) => ({ value: sector.id, label: sector.name })));
  protected readonly sellerOptions = computed<SelectOption<string>[]>(() => (this.options()?.sellers ?? []).map((seller) => ({ value: seller.id, label: seller.name })));
  protected readonly termChoices = computed(() => termOptions(this.options()?.creditTermDays ?? [5, 15, 30]));

  /** The rules the form holds, as the API takes them. */
  protected readonly rules = computed<SegmentRules>(() => {
    const term = this.term();
    const days = Number(this.lastPurchaseDays());
    return {
      sectorId: this.sectorId(),
      lastPurchaseOverDays: this.lastPurchaseDays().trim() && Number.isFinite(days) ? days : null,
      minDiscountPercent: this.minDiscount().trim() ? this.minDiscount().trim().replace(',', '.') : null,
      creditTerm: term === 'CASH' ? { mode: 'CASH' } : term === 'UNTIL' ? { mode: 'UNTIL' } : term ? { mode: 'DAYS', days: Number(term) } : null,
      assignedUserId: this.sellerId(),
    };
  });
  private readonly checked = computed(() => validateSegmentRules(this.rules(), { requireRule: false }));
  protected readonly ruleTexts = computed(() => {
    const sectors = new Map((this.options()?.sectors ?? []).map((sector) => [sector.id, sector.name]));
    const sellers = new Map((this.options()?.sellers ?? []).map((seller) => [seller.id, seller.name]));
    return segmentRuleTexts(this.checked().rules, { sector: (id) => sectors.get(id) ?? 'desconocido', seller: (id) => sellers.get(id) ?? 'desconocido' });
  });
  protected readonly errors = computed<Record<string, string>>(() => {
    const errors: Record<string, string> = {};
    if (this.submitted() && !this.name().trim()) errors['name'] = 'Escribe el nombre del segmento.';
    const error = this.checked().error;
    if (error === 'LAST_PURCHASE_DAYS_INVALID') errors['lastPurchase'] = 'Escribe un número de días entero y mayor que cero.';
    if (error === 'DISCOUNT_INVALID') errors['discount'] = 'El descuento mínimo debe ser mayor que 0 y hasta 100.';
    return errors;
  });

  private previewTimer: ReturnType<typeof setTimeout> | undefined;

  constructor() {
    this.destroyRef.onDestroy(() => clearTimeout(this.previewTimer));
    this.api.options().subscribe({ next: (options) => this.options.set(options), error: () => undefined });
    if (this.segmentId) this.load(this.segmentId);
    // the preview follows the rules, a moment after the last change
    effect(() => {
      const rules = this.rules();
      const invalid = this.checked().error !== null;
      untracked(() => {
        clearTimeout(this.previewTimer);
        if (invalid) {
          this.preview.set(null);
          return;
        }
        this.previewTimer = setTimeout(() => this.refreshPreview(rules), PREVIEW_DEBOUNCE_MS);
      });
    });
  }

  protected load(id: string) {
    this.loading.set(true);
    this.loadFailed.set('');
    this.api.segment(id).subscribe({
      next: (segment) => {
        this.code.set(segment.code);
        this.name.set(segment.name);
        this.sectorId.set(segment.rules.sectorId ?? null);
        this.lastPurchaseDays.set(segment.rules.lastPurchaseOverDays ? String(segment.rules.lastPurchaseOverDays) : '');
        this.minDiscount.set(segment.rules.minDiscountPercent ?? '');
        this.term.set(segment.rules.creditTerm ? (segment.rules.creditTerm.mode === 'DAYS' ? String(segment.rules.creditTerm.days) : segment.rules.creditTerm.mode) : null);
        this.sellerId.set(segment.rules.assignedUserId ?? null);
        this.loading.set(false);
      },
      error: (err: unknown) => {
        this.loading.set(false);
        this.loadFailed.set(crmMessage(problemOf(err)));
      },
    });
  }

  private refreshPreview(rules: SegmentRules) {
    this.api.previewSegment(rules).subscribe({
      next: (preview) => {
        // an answer for rules that are no longer the ones in the form is dropped
        if (JSON.stringify(rules) !== JSON.stringify(this.rules())) return;
        this.previewFailed.set(false);
        this.preview.set(preview);
      },
      error: () => this.previewFailed.set(true),
    });
  }

  protected cancel() {
    void this.router.navigate(['/crm/segments']);
  }

  protected save(status: SegmentStatus) {
    if (this.saving()) return;
    this.submitted.set(true);
    this.submitError.set(null);
    if (Object.keys(this.errors()).length > 0 || !this.name().trim()) return;
    const validation = validateSegmentRules(this.rules(), { requireRule: status === 'ACTIVE' });
    if (validation.error === 'NO_RULES') {
      this.submitError.set('Un segmento activo necesita al menos una regla. Elige una o guárdalo como borrador.');
      return;
    }
    const body: SaveSegmentInput = { name: this.name().trim(), rules: validation.rules, status };
    this.saving.set(true);
    const request = this.segmentId ? this.api.updateSegment(this.segmentId, body) : this.api.createSegment(body);
    request.subscribe({
      next: (segment) => {
        this.saving.set(false);
        this.toast.success(status === 'DRAFT' ? `Borrador ${segment.code} guardado.` : `Segmento ${segment.code} guardado.`);
        void this.router.navigate(['/crm/segments']);
      },
      error: (err: unknown) => {
        this.saving.set(false);
        this.submitError.set(crmMessage(problemOf(err)));
      },
    });
  }
}
