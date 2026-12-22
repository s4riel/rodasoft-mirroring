import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { CONTENT_LIMITS } from '@rodasoft/domain';
import {
  ButtonComponent,
  FieldComponent,
  InputDirective,
  NoteComponent,
  TextareaDirective,
} from '@rodasoft/ui';
import { SiteContentApi } from '../../data-access/site-content.api';

const EMPTY = { name: '', email: '', phone: '', message: '', website: '' };
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE = /^\+?[\d\s()-]{6,30}$/;

/** HU-WEB-15 · The contact form. `website` is a honeypot: hidden from people, so a filled value means a bot. */
@Component({
  selector: 'rs-contact-form',
  imports: [ButtonComponent, FieldComponent, InputDirective, NoteComponent, RouterLink, TextareaDirective],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './contact-form.component.html',
  styleUrl: './contact-form.component.scss',
})
export class ContactFormComponent {
  private readonly api = inject(SiteContentApi);

  protected readonly limits = CONTENT_LIMITS;
  protected readonly draft = signal(EMPTY);
  protected readonly submitted = signal(false);
  protected readonly state = signal<'idle' | 'sending' | 'sent' | 'failed' | 'throttled'>('idle');

  protected readonly errors = computed(() => {
    const errors: { name?: string; email?: string; phone?: string; message?: string } = {};
    if (!this.submitted()) return errors;
    const d = this.draft();
    if (!d.name.trim()) errors.name = 'Escribe tu nombre.';
    if (d.email.trim() && !EMAIL.test(d.email.trim())) errors.email = 'Revisa el correo.';
    else if (!d.email.trim() && !d.phone.trim())
      errors.email = 'Deja un correo o un teléfono para responderte.';
    if (d.phone.trim() && !PHONE.test(d.phone.trim())) errors.phone = 'Revisa el teléfono.';
    if (d.message.trim().length < CONTENT_LIMITS.contactMessageMin)
      errors.message = `Escribe al menos ${CONTENT_LIMITS.contactMessageMin} caracteres.`;
    return errors;
  });

  protected set(key: keyof typeof EMPTY, value: string): void {
    this.draft.update((d) => ({ ...d, [key]: value }));
  }

  protected submit(event: Event): void {
    event.preventDefault();
    if (this.state() === 'sending') return;
    this.submitted.set(true);
    if (Object.keys(this.errors()).length) {
      // wait for the error states to render, then take the keyboard to the first one
      const form = event.target as HTMLFormElement;
      setTimeout(() => form.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus());
      return;
    }
    const d = this.draft();
    this.state.set('sending');
    this.api
      .contact({
        name: d.name.trim(),
        message: d.message.trim(),
        ...(d.email.trim() ? { email: d.email.trim() } : {}),
        ...(d.phone.trim() ? { phone: d.phone.trim() } : {}),
        ...(d.website ? { website: d.website } : {}),
      })
      .subscribe({
        next: () => {
          this.state.set('sent');
          this.draft.set(EMPTY);
          this.submitted.set(false);
        },
        error: (error: { status?: number }) => this.state.set(error.status === 429 ? 'throttled' : 'failed'),
      });
  }
}
