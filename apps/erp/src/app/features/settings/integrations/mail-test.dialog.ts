import { ChangeDetectionStrategy, Component, DestroyRef, effect, inject, input, model, output, signal, untracked } from '@angular/core';
import type { MailSettingsView } from '@rodasoft/domain';
import { ButtonComponent, FieldComponent, InputDirective, ModalComponent, NoteComponent } from '@rodasoft/ui';
import { problemOf } from '../../../core/api-error';
import { ContextStore } from '../../../core/context.store';
import { SettingsApi } from '../settings-api.service';
import { mailErrorText } from './integrations-format';
import { settingsMessage } from '../settings-format';

export const TEST_POLL_MS = 2_000;
export const TEST_POLL_LIMIT_MS = 30_000;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

type Phase = 'form' | 'sending' | 'waiting' | 'ok' | 'failed' | 'timeout';

/** HU-CFG-05 · "Enviar correo de prueba": queues one and asks the summary every 2 s (up to 30 s) until the worker says how it went. */
@Component({
  selector: 'rs-mail-test-dialog',
  imports: [ButtonComponent, FieldComponent, InputDirective, ModalComponent, NoteComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './mail-test.dialog.html',
  styleUrl: './mail-test.dialog.scss',
})
export class MailTestDialog {
  private readonly api = inject(SettingsApi);
  private readonly context = inject(ContextStore);
  private readonly destroyRef = inject(DestroyRef);
  private timer: ReturnType<typeof setInterval> | null = null;

  readonly open = model(false);
  readonly mail = input.required<MailSettingsView>();
  /** The test ended (with any result): the page reloads its card. */
  readonly finished = output<void>();

  protected readonly to = signal('');
  protected readonly phase = signal<Phase>('form');
  protected readonly submitted = signal(false);
  protected readonly error = signal('');

  constructor() {
    this.destroyRef.onDestroy(() => this.stopPolling());
    effect(() => {
      if (!this.open()) return untracked(() => this.stopPolling());
      untracked(() => {
        this.to.set(this.context.context()?.user.email ?? '');
        this.phase.set('form');
        this.submitted.set(false);
        this.error.set('');
      });
    });
  }

  protected get toError(): string {
    if (!this.submitted()) return '';
    const value = this.to().trim();
    if (!value) return 'Escribe el correo que recibirá la prueba.';
    return EMAIL.test(value) ? '' : 'Escribe un correo válido.';
  }

  protected submit() {
    if (this.phase() === 'sending' || this.phase() === 'waiting') return;
    this.submitted.set(true);
    if (this.toError) return;
    this.phase.set('sending');
    this.error.set('');
    this.api.testMail(this.to().trim()).subscribe({
      next: () => {
        this.phase.set('waiting');
        this.poll();
      },
      error: (err: unknown) => {
        this.phase.set('form');
        this.error.set(settingsMessage(problemOf(err)));
      },
    });
  }

  private poll() {
    this.stopPolling();
    const startedAt = Date.now();
    this.timer = setInterval(() => {
      this.api.integrations().subscribe({
        next: ({ mail }) => {
          const result = mail.lastTest;
          if (result && result.status !== 'PENDING') {
            this.stopPolling();
            this.phase.set(result.status === 'OK' ? 'ok' : 'failed');
            this.error.set(mailErrorText(result.error));
            this.finished.emit();
          } else if (Date.now() - startedAt >= TEST_POLL_LIMIT_MS) {
            this.stopPolling();
            this.phase.set('timeout');
            this.finished.emit();
          }
        },
        error: () => undefined, // a lost request: the next tick asks again
      });
    }, TEST_POLL_MS);
  }

  private stopPolling() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
}
