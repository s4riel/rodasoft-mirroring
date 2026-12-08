import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import type { IntegrationsSummary } from '@rodasoft/domain';
import { ButtonComponent, CanDirective, DataFieldComponent, EmptyStateIllustratedComponent, LinkComponent, PageHeaderComponent, SkeletonComponent, StatusPillComponent } from '@rodasoft/ui';
import { RouterLink } from '@angular/router';
import { problemOf } from '../../../core/api-error';
import { SettingsApi } from '../settings-api.service';
import { formatInstant, settingsMessage } from '../settings-format';
import { connectionState, formatMoment, mailErrorText, mailState, MAIL_PROVIDER_LABELS, RESULT_LABELS, siatState } from './integrations-format';
import { MailSettingsDialog } from './mail-settings.dialog';
import { MailTestDialog } from './mail-test.dialog';

/**
 * HU-CFG-05 · "Integraciones": one card per external service. SIAT shows its state (the setup lives in Facturación › Configuración fiscal);
 * Correo is configured here (own SMTP or Resend, with a test e-mail); WhatsApp and the payment gateway wait for the client to choose a provider.
 */
@Component({
  selector: 'rs-settings-integrations-page',
  imports: [
    ButtonComponent,
    CanDirective,
    DataFieldComponent,
    EmptyStateIllustratedComponent,
    LinkComponent,
    MailSettingsDialog,
    MailTestDialog,
    PageHeaderComponent,
    RouterLink,
    SkeletonComponent,
    StatusPillComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './integrations.page.html',
  styleUrls: ['../settings-list.scss', './integrations.page.scss'],
})
export class IntegrationsPage {
  private readonly api = inject(SettingsApi);

  protected readonly breadcrumbs = [{ label: 'Inicio', link: '/' }, { label: 'Configuración', link: '/settings' }, { label: 'Integraciones' }];
  protected readonly state = signal<'loading' | 'ready' | 'error' | 'forbidden'>('loading');
  protected readonly errorMessage = signal('');
  protected readonly summary = signal<IntegrationsSummary | null>(null);
  protected readonly configOpen = signal(false);
  protected readonly testOpen = signal(false);

  protected readonly siat = computed(() => this.summary()?.siat ?? null);
  protected readonly mail = computed(() => this.summary()?.mail ?? null);
  protected readonly siatPill = computed(() => {
    const siat = this.siat();
    return siat ? siatState(siat) : null;
  });
  protected readonly mailPill = computed(() => {
    const mail = this.mail();
    return mail ? mailState(mail) : null;
  });
  protected readonly connection = computed(() => connectionState(this.siat()?.connection.status ?? 'UNKNOWN'));
  protected readonly providerLabel = computed(() => {
    const mail = this.mail();
    return mail?.enabled && mail.provider ? MAIL_PROVIDER_LABELS[mail.provider] : 'Configuración del sistema';
  });
  protected readonly sender = computed(() => {
    const mail = this.mail();
    return mail?.enabled && mail.fromEmail ? `${mail.fromName} <${mail.fromEmail}>` : '';
  });

  protected readonly results = RESULT_LABELS;
  protected readonly formatMoment = formatMoment;
  protected readonly mailErrorText = mailErrorText;

  constructor() {
    this.reload();
  }

  protected reload() {
    this.state.set('loading');
    this.api.integrations().subscribe({
      next: (summary) => {
        this.summary.set(summary);
        this.state.set('ready');
      },
      error: (err: unknown) => {
        const problem = problemOf(err);
        this.errorMessage.set(settingsMessage(problem));
        this.state.set(problem.status === 403 ? 'forbidden' : 'error');
      },
    });
  }

  /** The mail card changed (saved, switched off or tested): reload it without the skeleton flash. */
  protected refresh() {
    this.api.integrations().subscribe({ next: (summary) => this.summary.set(summary) });
  }

  protected signatureText(siat: IntegrationsSummary['siat']): string {
    if (!siat.signature.present) return 'Sin firma digital';
    const until = formatInstant(siat.signature.expiresAt);
    return siat.signature.health === 'EXPIRED' ? `Venció el ${until}` : `Vigente hasta el ${until}`;
  }
}
