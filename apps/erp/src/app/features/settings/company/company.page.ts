import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import type { SettingsCompany, UpdateCompanyInput } from '@rodasoft/domain';
import { ButtonComponent, CanDirective, EmptyStateIllustratedComponent, FieldComponent, InputDirective, NoteComponent, PageHeaderComponent, SkeletonComponent, ToastService } from '@rodasoft/ui';
import { problemOf } from '../../../core/api-error';
import { SettingsApi } from '../settings-api.service';
import { settingsMessage } from '../settings-format';

type Draft = { legalName: string; tradeName: string; nit: string; phone: string; email: string; address: string };
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const LOGO_TYPES = ['image/png', 'image/jpeg', 'image/webp'];

/** HU-CFG-01 · Company data: legal and trade name, NIT, contact and logo. The NIT is locked once SIAT is in production. */
@Component({
  selector: 'rs-settings-company-page',
  imports: [ButtonComponent, CanDirective, EmptyStateIllustratedComponent, FieldComponent, InputDirective, NoteComponent, PageHeaderComponent, SkeletonComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './company.page.html',
  styleUrl: '../settings-list.scss',
})
export class CompanyPage {
  private readonly api = inject(SettingsApi);
  private readonly toast = inject(ToastService);

  protected readonly breadcrumbs = [{ label: 'Inicio', link: '/' }, { label: 'Configuración', link: '/settings' }, { label: 'Empresa' }];
  protected readonly state = signal<'loading' | 'ready' | 'error' | 'forbidden'>('loading');
  protected readonly errorMessage = signal('');
  protected readonly company = signal<SettingsCompany | null>(null);
  protected readonly draft = signal<Draft>({ legalName: '', tradeName: '', nit: '', phone: '', email: '', address: '' });
  protected readonly submitted = signal(false);
  protected readonly saving = signal(false);
  protected readonly submitError = signal<string | null>(null);
  protected readonly logoUrl = signal<string | null>(null);
  protected readonly logoError = signal<string | null>(null);

  protected readonly errors = computed(() => {
    const errors: Partial<Record<keyof Draft, string>> = {};
    if (!this.submitted()) return errors;
    const d = this.draft();
    if (!d.legalName.trim()) errors.legalName = 'Escribe la razón social.';
    if (!d.tradeName.trim()) errors.tradeName = 'Escribe el nombre comercial.';
    if (!/^\d{5,15}$/.test(d.nit.trim())) errors.nit = 'El NIT lleva entre 5 y 15 dígitos.';
    if (d.email.trim() && !EMAIL.test(d.email.trim())) errors.email = 'Escribe un correo válido.';
    return errors;
  });

  constructor() {
    this.reload();
  }

  protected reload() {
    this.state.set('loading');
    this.api.company().subscribe({
      next: (company) => {
        this.apply(company);
        this.state.set('ready');
        if (company.hasLogo) this.loadLogo();
      },
      error: (err: unknown) => {
        const problem = problemOf(err);
        this.errorMessage.set(settingsMessage(problem));
        this.state.set(problem.status === 403 ? 'forbidden' : 'error');
      },
    });
  }

  private apply(company: SettingsCompany) {
    this.company.set(company);
    this.draft.set({
      legalName: company.legalName,
      tradeName: company.tradeName,
      nit: company.nit,
      phone: company.phone ?? '',
      email: company.email ?? '',
      address: company.address ?? '',
    });
  }

  private loadLogo() {
    this.api.logo().subscribe({ next: (blob) => this.logoUrl.set(URL.createObjectURL(blob)), error: () => this.logoUrl.set(null) });
  }

  protected set(key: keyof Draft, value: string) {
    this.draft.update((d) => ({ ...d, [key]: value }));
  }

  protected submit() {
    if (this.saving()) return;
    this.submitted.set(true);
    if (Object.keys(this.errors()).length) return;
    const d = this.draft();
    const body: UpdateCompanyInput = {
      legalName: d.legalName.trim(),
      tradeName: d.tradeName.trim(),
      phone: d.phone.trim() || null,
      email: d.email.trim() || null,
      address: d.address.trim() || null,
      ...(this.company()?.nitLocked ? {} : { nit: d.nit.trim() }),
    };
    this.saving.set(true);
    this.submitError.set(null);
    this.api.updateCompany(body).subscribe({
      next: (updated) => {
        this.saving.set(false);
        this.submitted.set(false);
        this.apply(updated);
        this.toast.success('Datos de la empresa guardados.');
      },
      error: (err: unknown) => {
        this.saving.set(false);
        this.submitError.set(settingsMessage(problemOf(err)));
      },
    });
  }

  protected pickLogo(event: Event) {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    this.logoError.set(null);
    if (!LOGO_TYPES.includes(file.type)) {
      this.logoError.set('El logo debe ser una imagen PNG, JPG o WEBP.');
      return;
    }
    this.api.uploadLogo(file).subscribe({
      next: (updated) => {
        this.company.set(updated);
        this.toast.success('Logo actualizado.');
        this.loadLogo();
      },
      error: (err: unknown) => this.logoError.set(settingsMessage(problemOf(err))),
    });
  }
}
