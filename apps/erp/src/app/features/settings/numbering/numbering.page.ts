import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { NUMBERING_PADDING_MAX, NUMBERING_PREFIX_RULE, printSeriesNumber, type NumberingSeries, type UpdateNumberingInput } from '@rodasoft/domain';
import {
  ButtonComponent,
  CanDirective,
  DocTableCellDirective,
  DocTableColumn,
  DocTableComponent,
  DocTableRow,
  EmptyStateIllustratedComponent,
  FieldComponent,
  InputDirective,
  ModalComponent,
  NoteComponent,
  NumericInputDirective,
  PageHeaderComponent,
  SelectComponent,
  SelectOption,
  SkeletonComponent,
  ToastService,
} from '@rodasoft/ui';
import { problemOf } from '../../../core/api-error';
import { SettingsApi } from '../settings-api.service';
import { settingsMessage } from '../settings-format';

const COLUMNS: DocTableColumn[] = [
  { key: 'label', label: 'Documento' },
  { key: 'module', label: 'Módulo' },
  { key: 'branch', label: 'Sucursal' },
  { key: 'example', label: 'Próximo número', type: 'code' },
  { key: 'last', label: 'Último emitido', type: 'number' },
  { key: 'actions', label: '', type: 'custom', action: true, align: 'end' },
];

const MODULES: Record<NumberingSeries['module'], string> = { SALES: 'Ventas', PURCHASING: 'Compras', CRM: 'CRM', INVOICING: 'Facturación', ACCOUNTING: 'Contabilidad' };

/** One row per series: a document type and, for the per-branch ones, its branch. */
const idOf = (item: NumberingSeries) => `${item.key ?? item.label}|${item.branchId ?? ''}`;

/** HU-CFG-04 · Document numbering: prefix, digits and next number of each series (per branch for sales, purchase orders…). It never goes backwards; SIAT and the books keep their own. */
@Component({
  selector: 'rs-settings-numbering-page',
  imports: [
    ButtonComponent,
    CanDirective,
    DocTableCellDirective,
    DocTableComponent,
    EmptyStateIllustratedComponent,
    FieldComponent,
    InputDirective,
    ModalComponent,
    NoteComponent,
    NumericInputDirective,
    PageHeaderComponent,
    RouterLink,
    SelectComponent,
    SkeletonComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './numbering.page.html',
  styleUrl: '../settings-list.scss',
})
export class NumberingPage {
  private readonly api = inject(SettingsApi);
  private readonly toast = inject(ToastService);

  protected readonly breadcrumbs = [{ label: 'Inicio', link: '/' }, { label: 'Configuración', link: '/settings' }, { label: 'Numeración' }];
  protected readonly columns = COLUMNS;
  protected readonly skeletonRows = Array.from({ length: 4 }, (_, i) => i);
  protected readonly state = signal<'loading' | 'ready' | 'error' | 'forbidden'>('loading');
  protected readonly errorMessage = signal('');
  protected readonly series = signal<readonly NumberingSeries[]>([]);
  /** `''`: every branch; otherwise the id of the branch whose series are listed (the company-wide ones and the read-only ones always are). */
  protected readonly branchFilter = signal('');
  protected readonly branchOptions = computed<SelectOption[]>(() => {
    const seen = new Map<string, string>();
    for (const item of this.series()) if (item.branchId && item.branchName) seen.set(item.branchId, item.branchName);
    return [{ value: '', label: 'Todas las sucursales' }, ...[...seen].map(([value, label]) => ({ value, label }))];
  });

  protected readonly editing = signal<NumberingSeries | null>(null);
  protected readonly formOpen = signal(false);
  protected readonly prefix = signal('');
  protected readonly padding = signal('');
  protected readonly next = signal('');
  protected readonly submitted = signal(false);
  protected readonly saving = signal(false);
  protected readonly submitError = signal<string | null>(null);

  protected readonly prefixError = computed(() => (this.submitted() && !NUMBERING_PREFIX_RULE.test(this.prefix().trim().toUpperCase()) ? 'Hasta 8 letras, números o guiones; empieza con letra o número.' : ''));
  protected readonly paddingError = computed(() => {
    if (!this.submitted()) return '';
    const value = Number(this.padding());
    return Number.isInteger(value) && value >= 1 && value <= NUMBERING_PADDING_MAX ? '' : `Entre 1 y ${NUMBERING_PADDING_MAX} dígitos.`;
  });
  protected readonly nextError = computed(() => {
    const series = this.editing();
    if (!this.submitted() || !series) return '';
    const value = Number(this.next());
    if (!Number.isInteger(value) || value < 1) return 'Escribe un número entero mayor que cero.';
    return value <= series.last ? `Debe ser mayor al último emitido (${series.last}).` : '';
  });
  /** What the next document will be called with the values in the form. */
  protected readonly preview = computed(() => {
    const padding = Number(this.padding());
    const next = Number(this.next());
    if (!Number.isInteger(padding) || padding < 1 || padding > NUMBERING_PADDING_MAX || !Number.isInteger(next) || next < 1) return '';
    return printSeriesNumber(this.prefix().trim().toUpperCase(), padding, next, this.editing()?.branchShortCode);
  });

  /** The series on screen: with a branch chosen, the series of that branch plus the ones that belong to the whole company. */
  protected readonly visible = computed(() => {
    const branch = this.branchFilter();
    return this.series().filter((item) => !branch || !item.branchId || item.branchId === branch);
  });

  protected readonly rows = computed<DocTableRow[]>(() =>
    this.visible().map((item) => ({
      id: idOf(item),
      label: item.label,
      cells: { label: item.label, module: MODULES[item.module], branch: item.readOnly ? '' : (item.branchName ?? 'Toda la empresa'), example: item.example, last: item.last },
    })),
  );

  constructor() {
    this.reload();
  }

  protected seriesOf(id: string): NumberingSeries | undefined {
    return this.series().find((item) => idOf(item) === id);
  }

  protected reload() {
    this.state.set('loading');
    this.api.numbering().subscribe({
      next: (series) => {
        this.series.set(series);
        this.state.set('ready');
      },
      error: (err: unknown) => {
        const problem = problemOf(err);
        this.errorMessage.set(settingsMessage(problem));
        this.state.set(problem.status === 403 ? 'forbidden' : 'error');
      },
    });
  }

  protected openEdit(series: NumberingSeries) {
    this.editing.set(series);
    this.prefix.set(series.prefix);
    this.padding.set(String(series.padding));
    this.next.set(String(series.next));
    this.submitted.set(false);
    this.saving.set(false);
    this.submitError.set(null);
    this.formOpen.set(true);
  }

  protected submit() {
    const series = this.editing();
    if (this.saving() || !series?.key) return;
    this.submitted.set(true);
    if (this.prefixError() || this.paddingError() || this.nextError()) return;
    const body: UpdateNumberingInput = {
      ...(series.branchId ? { branchId: series.branchId } : {}),
      prefix: this.prefix().trim().toUpperCase(),
      padding: Number(this.padding()),
      ...(Number(this.next()) !== series.next ? { next: Number(this.next()) } : {}),
    };
    this.saving.set(true);
    this.submitError.set(null);
    this.api.updateNumbering(series.key, body).subscribe({
      next: () => {
        this.saving.set(false);
        this.formOpen.set(false);
        this.toast.success('Numeración guardada.');
        this.reload();
      },
      error: (err: unknown) => {
        this.saving.set(false);
        this.submitError.set(settingsMessage(problemOf(err)));
      },
    });
  }
}
