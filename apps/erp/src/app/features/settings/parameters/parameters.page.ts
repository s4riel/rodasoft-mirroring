import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { CompanySettingKey, ParameterItem, ParametersResponse } from '@rodasoft/domain';
import {
  AccordionComponent,
  ButtonComponent,
  CanDirective,
  CheckboxComponent,
  EmptyStateIllustratedComponent,
  FieldComponent,
  InputDirective,
  NoteComponent,
  NumericInputDirective,
  PageHeaderComponent,
  SelectComponent,
  SkeletonComponent,
  SwitchComponent,
  ToastService,
  type SelectOption,
} from '@rodasoft/ui';
import { problemOf } from '../../../core/api-error';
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

/** The parameters of the company, grouped by section, generated from the settings metadata (HU-CFG, "Parámetros"). */
@Component({
  selector: 'rs-settings-parameters-page',
  imports: [
    AccordionComponent,
    ButtonComponent,
    CanDirective,
    CheckboxComponent,
    EmptyStateIllustratedComponent,
    FieldComponent,
    InputDirective,
    NoteComponent,
    NumericInputDirective,
    PageHeaderComponent,
    RouterLink,
    SelectComponent,
    SkeletonComponent,
    SwitchComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './parameters.page.html',
  styleUrl: '../settings-list.scss',
})
export class ParametersPage {
  private readonly api = inject(SettingsApi);
  private readonly toast = inject(ToastService);

  protected readonly breadcrumbs = [{ label: 'Inicio', link: '/' }, { label: 'Configuración', link: '/settings' }, { label: 'Parámetros' }];
  protected readonly skeletonRows = Array.from({ length: 4 }, (_, i) => i);
  protected readonly state = signal<'loading' | 'ready' | 'error' | 'forbidden'>('loading');
  protected readonly errorMessage = signal('');
  protected readonly response = signal<ParametersResponse>({ sections: [] });
  /** What each control holds right now, by key. */
  protected readonly drafts = signal<Readonly<Record<string, ParameterDraft>>>({});
  protected readonly savingSection = signal<string | null>(null);
  protected readonly sectionError = signal<Readonly<Record<string, string>>>({});

  constructor() {
    this.reload();
  }

  protected reload() {
    this.state.set('loading');
    this.api.parameters().subscribe({
      next: (response) => {
        this.apply(response);
        this.state.set('ready');
      },
      error: (err: unknown) => {
        const problem = problemOf(err);
        this.errorMessage.set(settingsMessage(problem));
        this.state.set(problem.status === 403 ? 'forbidden' : 'error');
      },
    });
  }

  private apply(response: ParametersResponse) {
    this.response.set(response);
    this.drafts.set(Object.fromEntries(response.sections.flatMap((section) => section.items.map((item) => [item.key, draftOf(item)]))));
  }

  protected optionsOf(item: ParameterItem): SelectOption[] {
    return item.options.map((option) => ({ value: option.value, label: option.label }));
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
    return JSON.stringify(this.draft(item)) !== JSON.stringify(draftOf(item));
  }

  protected changedIn(section: ParametersResponse['sections'][number]): ParameterItem[] {
    return section.items.filter((item) => item.control !== 'readonly' && this.isChanged(item));
  }

  protected defaultText(item: ParameterItem): string {
    const value = item.defaultValue;
    if (value === null || value === undefined) return 'sin límite';
    if (typeof value === 'boolean') return value ? 'Sí' : 'No';
    if (Array.isArray(value)) return value.map((v) => item.options.find((o) => o.value === v)?.label ?? String(v)).join(', ');
    return item.options.find((o) => o.value === value)?.label ?? String(value);
  }

  protected saveSection(section: ParametersResponse['sections'][number]) {
    const changed = this.changedIn(section);
    if (!changed.length || this.savingSection()) return;
    const values: Partial<Record<CompanySettingKey, unknown>> = {};
    for (const item of changed) values[item.key] = inputOf(item, this.draft(item));
    this.send(section.prefix, { values }, 'Parámetros guardados.');
  }

  protected restore(item: ParameterItem) {
    this.send(item.section, { reset: [item.key] }, 'Se restableció el valor por defecto.');
  }

  private send(prefix: string, body: { values?: Partial<Record<CompanySettingKey, unknown>>; reset?: CompanySettingKey[] }, done: string) {
    this.savingSection.set(prefix);
    this.sectionError.update((errors) => ({ ...errors, [prefix]: '' }));
    this.api.updateParameters(body).subscribe({
      next: (response) => {
        this.savingSection.set(null);
        this.apply(response);
        this.toast.success(done);
      },
      error: (err: unknown) => {
        this.savingSection.set(null);
        this.sectionError.update((errors) => ({ ...errors, [prefix]: settingsMessage(problemOf(err)) }));
      },
    });
  }
}
