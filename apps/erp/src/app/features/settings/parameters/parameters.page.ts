import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, HostListener, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import type { CompanySettingKey, ParameterItem, ParametersResponse } from '@rodasoft/domain';
import {
  AccordionComponent,
  ButtonComponent,
  CheckboxComponent,
  EmptyStateIllustratedComponent,
  IconComponent,
  InputDirective,
  InputGroupComponent,
  ModalComponent,
  MoneyInputComponent,
  NoteComponent,
  NumericInputDirective,
  PageHeaderComponent,
  RS_PERMISSIONS,
  SaveBarComponent,
  SelectComponent,
  SettingRowComponent,
  SkeletonComponent,
  SwitchComponent,
  TabComponent,
  TabsComponent,
  ToastService,
  type SelectOption,
} from '@rodasoft/ui';
import { problemOf } from '../../../core/api-error';
import type { ConfirmsLeave } from '../../../core/unsaved-changes.guard';
import { SettingsApi } from '../settings-api.service';
import { settingsMessage } from '../settings-format';

/** What the form holds for a parameter: a boolean (switch), a list of values (multi) or the text typed. */
export type ParameterDraft = boolean | string | string[];

const unlimited = (item: ParameterItem) => item.nullable && item.value === null;

/** The text or flag a control shows for the stored value of a parameter. */
export function draftOf(item: ParameterItem): ParameterDraft {
  switch (item.control) {
    case 'switch':
      return item.value === true;
    case 'multi':
      return Array.isArray(item.value) ? item.value.map(String) : [];
    case 'intList':
      return Array.isArray(item.value) ? item.value.join(', ') : '';
    default:
      return unlimited(item) || item.value === null || item.value === undefined ? '' : String(item.value);
  }
}

/** The value to send for what the form holds; `undefined` when the text cannot be read (the server then says why). */
export function inputOf(item: ParameterItem, draft: ParameterDraft): unknown {
  switch (item.control) {
    case 'switch':
      return draft === true;
    case 'multi':
      return draft as string[];
    case 'intList':
      return String(draft)
        .split(/[,\s]+/)
        .filter(Boolean)
        .map(Number);
    case 'integer': {
      const text = String(draft).trim();
      if (!text) return item.nullable ? null : Number.NaN;
      return Number(text);
    }
    case 'money': {
      const text = String(draft).trim().replace(',', '.');
      if (!text) return item.nullable ? null : '';
      return text;
    }
    default:
      return String(draft);
  }
}

/** A comparable form of what a control holds: numbers ignore how they are written (`1500,5` equals `1500.50`) and lists ignore the order. */
function keyOf(item: ParameterItem, draft: ParameterDraft | undefined): string {
  if (Array.isArray(draft)) return JSON.stringify([...draft].sort());
  if (typeof draft === 'string' && item.control === 'intList') return JSON.stringify(draft.split(/[,\s]+/).filter(Boolean).map(Number));
  if (typeof draft === 'string') {
    const text = draft.trim().replace(',', '.');
    return (item.control === 'integer' || item.control === 'money') && /^\d+(\.\d+)?$/.test(text) ? String(Number(text)) : draft.trim();
  }
  return JSON.stringify(draft ?? null);
}

type Section = ParametersResponse['sections'][number];

/** A section as the screen shows it: the parameters that can be used and the ones that are not available yet. */
interface SectionView {
  prefix: string;
  title: string;
  items: ParameterItem[];
  /** Parameters the system does not support yet: kept apart, in a collapsed group. */
  soon: ParameterItem[];
  /** Parameters with an edit that was not saved yet. */
  changed: ParameterItem[];
}

/** A switch whose only accepted value is "off" is not available yet. */
const isComingSoon = (item: ParameterItem) => item.control === 'switch' && item.unsupported.includes(true);

/** Lower case without accents, so a search for "facturacion" finds "Facturación". */
const fold = (text: string) => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/** The parameters of the company, grouped by module, generated from the settings metadata (HU-CFG, "Parámetros"). */
@Component({
  selector: 'rs-settings-parameters-page',
  imports: [
    AccordionComponent,
    ButtonComponent,
    CheckboxComponent,
    EmptyStateIllustratedComponent,
    FormsModule,
    IconComponent,
    InputDirective,
    InputGroupComponent,
    ModalComponent,
    MoneyInputComponent,
    NgTemplateOutlet,
    NoteComponent,
    NumericInputDirective,
    PageHeaderComponent,
    RouterLink,
    SaveBarComponent,
    SelectComponent,
    SettingRowComponent,
    SkeletonComponent,
    SwitchComponent,
    TabComponent,
    TabsComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './parameters.page.html',
  styleUrl: './parameters.page.scss',
})
export class ParametersPage implements ConfirmsLeave {
  private readonly api = inject(SettingsApi);
  private readonly toast = inject(ToastService);
  private readonly permissions = inject(RS_PERMISSIONS);

  protected readonly breadcrumbs = [{ label: 'Inicio', link: '/' }, { label: 'Configuración', link: '/settings' }, { label: 'Parámetros' }];
  protected readonly skeletonRows = Array.from({ length: 4 }, (_, i) => i);
  protected readonly state = signal<'loading' | 'ready' | 'error' | 'forbidden'>('loading');
  protected readonly errorMessage = signal('');
  protected readonly response = signal<ParametersResponse>({ sections: [] });
  /** What each control holds right now, by key. */
  protected readonly drafts = signal<Readonly<Record<string, ParameterDraft>>>({});
  protected readonly savingSection = signal<string | null>(null);
  protected readonly sectionError = signal<Readonly<Record<string, string>>>({});
  /** The text of the search box. */
  protected readonly query = signal('');
  /** The module that is open (the first one until the person picks another). */
  protected readonly tab = signal<string | undefined>(undefined);
  protected readonly leaveOpen = signal(false);
  private leaveDecision: ((leave: boolean) => void) | null = null;

  /** Who may change the parameters; the others see them, without controls to edit. */
  protected readonly canEdit = computed(() => this.permissions().has('settings.company.edit'));
  protected readonly searching = computed(() => this.query().trim().length > 0);

  /** Every module with its parameters, split into usable and not available yet. */
  private readonly allViews = computed<SectionView[]>(() =>
    this.response().sections.map((section) => this.viewOf(section, section.items)),
  );
  /** The modules the screen shows: all of them in tabs, or only those with a match while searching. */
  protected readonly views = computed<SectionView[]>(() => {
    const words = fold(this.query()).split(/\s+/).filter(Boolean);
    if (!words.length) return this.allViews();
    return this.response()
      .sections.map((section) =>
        this.viewOf(
          section,
          section.items.filter((item) => {
            const haystack = fold(`${item.label} ${item.help} ${section.title}`);
            return words.every((word) => haystack.includes(word));
          }),
        ),
      )
      .filter((view) => view.items.length + view.soon.length > 0);
  });
  protected readonly totalChanged = computed(() => this.allViews().reduce((total, view) => total + view.changed.length, 0));

  constructor() {
    this.reload();
  }

  private viewOf(section: Section, items: ParameterItem[]): SectionView {
    return {
      prefix: section.prefix,
      title: section.title,
      items: items.filter((item) => !isComingSoon(item)),
      soon: items.filter(isComingSoon),
      /** Over the whole module, not only the matches of the search: saving must not leave hidden edits behind. */
      changed: this.changedIn(section),
    };
  }

  protected reload() {
    this.state.set('loading');
    this.api.parameters().subscribe({
      next: (response) => {
        this.apply(response, null);
        this.state.set('ready');
      },
      error: (err: unknown) => {
        const problem = problemOf(err);
        this.errorMessage.set(settingsMessage(problem));
        this.state.set(problem.status === 403 ? 'forbidden' : 'error');
      },
    });
  }

  /** Takes the stored values; the edits of other parameters that were not saved stay as they are. `fresh`: the keys to reload (`null`: all). */
  private apply(response: ParametersResponse, fresh: ReadonlySet<string> | null) {
    const before = this.drafts();
    const previous = new Map(this.response().sections.flatMap((section) => section.items.map((item) => [item.key, item] as const)));
    this.response.set(response);
    this.drafts.set(
      Object.fromEntries(
        response.sections.flatMap((section) =>
          section.items.map((item) => {
            const old = previous.get(item.key);
            const edited = !!old && !!fresh && !fresh.has(item.key) && keyOf(item, before[item.key]) !== keyOf(item, draftOf(old));
            return [item.key, edited ? before[item.key] : draftOf(item)] as const;
          }),
        ),
      ),
    );
  }

  /** The options of a select, without the values the system still refuses. */
  protected optionsOf(item: ParameterItem): SelectOption[] {
    return item.options.filter((option) => !item.unsupported.includes(option.value)).map((option) => ({ value: option.value, label: option.label }));
  }

  /** Amounts in bolivianos use the money field; the other numbers (percentages) a plain decimal one. */
  protected isAmount(item: ParameterItem): boolean {
    return item.control === 'money' && (item.unit ?? '').startsWith('Bs');
  }

  protected sizeOf(item: ParameterItem): 'auto' | 'sm' | 'md' | 'lg' {
    switch (item.control) {
      case 'switch':
        return 'auto';
      case 'integer':
        return 'sm';
      case 'money':
        return this.isAmount(item) ? 'md' : 'sm';
      case 'text':
        return 'lg';
      default:
        return 'md';
    }
  }

  protected draft(item: ParameterItem): ParameterDraft {
    return this.drafts()[item.key] ?? draftOf(item);
  }

  protected text(item: ParameterItem): string {
    return String(this.draft(item));
  }

  protected flag(item: ParameterItem): boolean {
    return this.draft(item) === true;
  }

  protected has(item: ParameterItem, value: string): boolean {
    const draft = this.draft(item);
    return Array.isArray(draft) && draft.includes(value);
  }

  protected setDraft(item: ParameterItem, value: ParameterDraft) {
    this.drafts.update((drafts) => ({ ...drafts, [item.key]: value }));
  }

  protected toggleOption(item: ParameterItem, value: string, on: boolean) {
    const current = (this.draft(item) as string[]) ?? [];
    this.setDraft(item, on ? [...new Set([...current, value])] : current.filter((v) => v !== value));
  }

  protected isChanged(item: ParameterItem): boolean {
    return keyOf(item, this.draft(item)) !== keyOf(item, draftOf(item));
  }

  /** The value differs from the default, whether it is saved or only typed. */
  protected isModified(item: ParameterItem): boolean {
    return item.control !== 'readonly' && keyOf(item, this.draft(item)) !== keyOf(item, this.defaultDraft(item));
  }

  private defaultDraft(item: ParameterItem): ParameterDraft {
    return draftOf({ ...item, value: item.defaultValue });
  }

  protected changedIn(section: Section): ParameterItem[] {
    return section.items.filter((item) => item.control !== 'readonly' && !isComingSoon(item) && this.isChanged(item));
  }

  /** "Por defecto: 500 filas". */
  protected defaultText(item: ParameterItem): string {
    const value = item.defaultValue;
    let text: string;
    if (value === null || value === undefined) text = 'sin límite';
    else if (typeof value === 'boolean') text = value ? 'Sí' : 'No';
    else if (Array.isArray(value)) text = value.map((v) => item.options.find((o) => o.value === v)?.label ?? String(v)).join(', ');
    else text = item.options.find((o) => o.value === value)?.label ?? String(value);
    const unit = item.unit && value !== null && value !== undefined && !Array.isArray(value) && typeof value !== 'boolean' ? ` ${item.unit}` : '';
    return `Por defecto: ${text}${unit}`;
  }

  protected saveSection(view: SectionView) {
    const changed = view.changed;
    if (!changed.length || this.savingSection()) return;
    const values: Partial<Record<CompanySettingKey, unknown>> = {};
    for (const item of changed) values[item.key] = inputOf(item, this.draft(item));
    this.send(view.prefix, { values }, new Set(changed.map((item) => item.key)), 'Parámetros guardados.');
  }

  /** Puts back what is stored for every edited parameter of the module. */
  protected discard(view: SectionView) {
    this.drafts.update((drafts) => ({ ...drafts, ...Object.fromEntries(view.changed.map((item) => [item.key, draftOf(item)])) }));
    this.sectionError.update((errors) => ({ ...errors, [view.prefix]: '' }));
  }

  /** "Restablecer": a saved value goes back to the default right away; a typed one is only put back in the field. */
  protected restore(item: ParameterItem) {
    if (this.savingSection()) return;
    if (item.isDefault) this.setDraft(item, this.defaultDraft(item));
    else this.send(item.section, { reset: [item.key] }, new Set([item.key]), 'Se restableció el valor por defecto.');
  }

  private send(
    prefix: string,
    body: { values?: Partial<Record<CompanySettingKey, unknown>>; reset?: CompanySettingKey[] },
    fresh: ReadonlySet<string>,
    done: string,
  ) {
    this.savingSection.set(prefix);
    this.sectionError.update((errors) => ({ ...errors, [prefix]: '' }));
    this.api.updateParameters(body).subscribe({
      next: (response) => {
        this.savingSection.set(null);
        this.apply(response, fresh);
        this.toast.success(done);
      },
      error: (err: unknown) => {
        this.savingSection.set(null);
        this.sectionError.update((errors) => ({ ...errors, [prefix]: settingsMessage(problemOf(err)) }));
      },
    });
  }

  /** A browser close or reload with unsaved changes asks too. */
  @HostListener('window:beforeunload', ['$event'])
  protected onBeforeUnload(event: BeforeUnloadEvent) {
    if (this.totalChanged() > 0) event.preventDefault();
  }

  /** Used by the route guard: resolves to whether the user may leave. */
  confirmLeave(): boolean | Promise<boolean> {
    if (this.totalChanged() === 0) return true;
    this.leaveDecision?.(false);
    this.leaveOpen.set(true);
    return new Promise<boolean>((resolve) => (this.leaveDecision = resolve));
  }

  protected decideLeave(leave: boolean) {
    this.leaveOpen.set(false);
    this.leaveDecision?.(leave);
    this.leaveDecision = null;
  }
}
