import { ChangeDetectionStrategy, Component, computed, effect, inject, input, model, output, signal, untracked } from '@angular/core';
import { validateMailSettings, type MailProvider, type MailSettingsIssue, type MailSettingsView, type SaveMailSettings } from '@rodasoft/domain';
import { ButtonComponent, FieldComponent, InputDirective, ModalComponent, NoteComponent, NumericInputDirective, RadioCardComponent, RadioCardGroupComponent, SwitchComponent, ToastService } from '@rodasoft/ui';
import { problemOf } from '../../../core/api-error';
import { SettingsApi } from '../settings-api.service';
import { settingsMessage } from '../settings-format';

interface MailForm {
  provider: MailProvider;
  fromName: string;
  fromEmail: string;
  replyTo: string;
  smtpHost: string;
  smtpPort: string;
  smtpSecure: boolean;
  smtpUser: string;
  smtpPassword: string;
  apiKey: string;
}

const EMPTY: MailForm = { provider: 'SMTP', fromName: '', fromEmail: '', replyTo: '', smtpHost: '', smtpPort: '587', smtpSecure: false, smtpUser: '', smtpPassword: '', apiKey: '' };

const MESSAGES: Partial<Record<keyof SaveMailSettings, { REQUIRED: string; INVALID: string }>> = {
  fromName: { REQUIRED: 'Escribe el nombre del remitente.', INVALID: 'El nombre del remitente no es válido.' },
  fromEmail: { REQUIRED: 'Escribe el correo del remitente.', INVALID: 'Escribe un correo válido.' },
  replyTo: { REQUIRED: 'Escribe un correo.', INVALID: 'Escribe un correo válido.' },
  smtpHost: { REQUIRED: 'Escribe el servidor SMTP.', INVALID: 'El servidor no es válido.' },
  smtpPort: { REQUIRED: 'Escribe el puerto.', INVALID: 'El puerto va de 1 a 65535.' },
  smtpUser: { REQUIRED: 'Escribe el usuario: sin él no se usa la contraseña.', INVALID: 'El usuario no es válido.' },
  smtpPassword: { REQUIRED: 'Escribe la contraseña del usuario.', INVALID: 'La contraseña no es válida.' },
  apiKey: { REQUIRED: 'Pega la clave de la API de Resend.', INVALID: 'La clave no es válida.' },
};

/** HU-CFG-05 · The company's e-mail configuration: its own SMTP or Resend. Saved secrets are never shown; leaving one empty keeps it. */
@Component({
  selector: 'rs-mail-settings-dialog',
  imports: [ButtonComponent, FieldComponent, InputDirective, ModalComponent, NoteComponent, NumericInputDirective, RadioCardComponent, RadioCardGroupComponent, SwitchComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './mail-settings.dialog.html',
  styleUrl: './mail-settings.dialog.scss',
})
export class MailSettingsDialog {
  private readonly api = inject(SettingsApi);
  private readonly toast = inject(ToastService);

  readonly open = model(false);
  readonly mail = input.required<MailSettingsView>();
  /** The configuration was saved or switched off. */
  readonly changed = output<MailSettingsView>();

  protected readonly form = signal<MailForm>({ ...EMPTY });
  protected readonly submitted = signal(false);
  protected readonly saving = signal(false);
  protected readonly submitError = signal<string | null>(null);

  /** The saved password only stays while the host, the port and the user are the saved ones: elsewhere it has to be typed again. */
  protected readonly keepsPassword = computed(() => {
    const mail = this.mail();
    const f = this.form();
    return mail.passwordPresent && mail.provider === 'SMTP' && f.provider === 'SMTP' && f.smtpHost.trim() === (mail.smtpHost ?? '') && Number(f.smtpPort) === mail.smtpPort && (f.smtpUser.trim() || null) === mail.smtpUser;
  });
  protected readonly smtp = computed(() => this.form().provider === 'SMTP');
  protected readonly issues = computed<MailSettingsIssue[]>(() => (this.submitted() ? validateMailSettings(this.body(), { passwordPresent: this.keepsPassword(), apiKeyPresent: this.mail().apiKeyPresent && this.mail().provider === 'RESEND' }) : []));

  constructor() {
    // every time the dialog opens it starts from what is saved (never from a secret)
    effect(() => {
      if (!this.open()) return;
      untracked(() => {
        const mail = this.mail();
        this.form.set(
          mail.provider
            ? { ...EMPTY, provider: mail.provider, fromName: mail.fromName ?? '', fromEmail: mail.fromEmail ?? '', replyTo: mail.replyTo ?? '', smtpHost: mail.smtpHost ?? '', smtpPort: String(mail.smtpPort ?? 587), smtpSecure: mail.smtpSecure, smtpUser: mail.smtpUser ?? '' }
            : { ...EMPTY },
        );
        this.submitted.set(false);
        this.saving.set(false);
        this.submitError.set(null);
      });
    });
  }

  protected set<K extends keyof MailForm>(key: K, value: MailForm[K]) {
    this.form.update((current) => ({ ...current, [key]: value }));
  }

  protected error(field: keyof SaveMailSettings): string {
    const issue = this.issues().find((i) => i.field === field);
    return issue ? (MESSAGES[field]?.[issue.rule] ?? 'El valor no es válido.') : '';
  }

  private body(): SaveMailSettings {
    const f = this.form();
    const port = f.smtpPort.trim() === '' ? null : Number(f.smtpPort);
    return {
      provider: f.provider,
      fromName: f.fromName.trim(),
      fromEmail: f.fromEmail.trim(),
      replyTo: f.replyTo.trim() || null,
      ...(f.provider === 'SMTP'
        ? { smtpHost: f.smtpHost.trim(), smtpPort: port, smtpSecure: f.smtpSecure, smtpUser: f.smtpUser.trim() || null, smtpPassword: f.smtpPassword || null }
        : { apiKey: f.apiKey.trim() || null }),
    };
  }

  protected submit() {
    if (this.saving()) return;
    this.submitted.set(true);
    if (this.issues().length > 0) return;
    this.saving.set(true);
    this.submitError.set(null);
    this.api.saveMail(this.body()).subscribe({
      next: (view) => {
        this.saving.set(false);
        this.open.set(false);
        this.toast.success('Configuración de correo guardada.');
        this.changed.emit(view);
      },
      error: (err: unknown) => {
        this.saving.set(false);
        this.submitError.set(settingsMessage(problemOf(err)));
      },
    });
  }

  /** Back to the system configuration: the saved data stays, switched off. */
  protected useSystem() {
    if (this.saving()) return;
    this.saving.set(true);
    this.submitError.set(null);
    this.api.disableMail().subscribe({
      next: (view) => {
        this.saving.set(false);
        this.open.set(false);
        this.toast.success('Los correos vuelven a salir con la configuración del sistema.');
        this.changed.emit(view);
      },
      error: (err: unknown) => {
        this.saving.set(false);
        this.submitError.set(settingsMessage(problemOf(err)));
      },
    });
  }
}
