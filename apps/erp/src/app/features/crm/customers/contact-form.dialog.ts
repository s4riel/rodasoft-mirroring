import { ChangeDetectionStrategy, Component, effect, inject, input, model, output, signal, untracked } from '@angular/core';
import type { CustomerContactItem, SaveContactInput } from '@rodasoft/domain';
import { ButtonComponent, FieldComponent, InputDirective, ModalComponent, NoteComponent, SwitchComponent, TextareaDirective } from '@rodasoft/ui';
import { problemOf } from '../../../core/api-error';
import { CrmApi } from '../crm-api.service';
import { crmMessage } from '../crm-format';

interface ContactForm {
  name: string;
  role: string;
  phone: string;
  whatsapp: string;
  email: string;
  note: string;
  isPrimary: boolean;
}

const EMPTY: ContactForm = { name: '', role: '', phone: '', whatsapp: '', email: '', note: '', isPrimary: false };

/**
 * CR-04 · New or edit contact of a customer (HU-CRM-07): name, role (Cargo), phone, WhatsApp, e-mail, note and the switch of the primary
 * contact. A customer has one primary; choosing another clears the first on the server in the same transaction.
 */
@Component({
  selector: 'rs-contact-form-dialog',
  imports: [ButtonComponent, FieldComponent, InputDirective, ModalComponent, NoteComponent, SwitchComponent, TextareaDirective],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './contact-form.dialog.html',
  styleUrl: './contact-form.dialog.scss',
})
export class ContactFormDialog {
  private readonly api = inject(CrmApi);

  readonly open = model(false);
  readonly customerId = input.required<string>();
  /** The contact being edited; null for a new one. */
  readonly contact = input<CustomerContactItem | null>(null);
  readonly saved = output<CustomerContactItem>();

  protected readonly form = signal<ContactForm>({ ...EMPTY });
  protected readonly submitted = signal(false);
  protected readonly saving = signal(false);
  protected readonly submitError = signal<string | null>(null);

  protected nameError = () => (this.submitted() && !this.form().name.trim() ? 'Escribe el nombre del contacto.' : '');
  protected emailError = () => {
    const email = this.form().email.trim();
    return this.submitted() && email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? 'El correo no es válido.' : '';
  };

  constructor() {
    // every time the dialog opens it starts from the contact, or clean
    effect(() => {
      if (!this.open()) return;
      untracked(() => {
        const contact = this.contact();
        this.form.set(
          contact
            ? { name: contact.name, role: contact.role ?? '', phone: contact.phone ?? '', whatsapp: contact.whatsapp ?? '', email: contact.email ?? '', note: contact.note ?? '', isPrimary: contact.isPrimary }
            : { ...EMPTY },
        );
        this.submitted.set(false);
        this.saving.set(false);
        this.submitError.set(null);
      });
    });
  }

  protected set<K extends keyof ContactForm>(key: K, value: ContactForm[K]) {
    this.form.update((current) => ({ ...current, [key]: value }));
  }

  protected submit() {
    if (this.saving()) return;
    this.submitted.set(true);
    if (this.nameError() || this.emailError()) return;
    const value = this.form();
    const body: SaveContactInput = {
      name: value.name.trim(),
      role: value.role.trim() || null,
      phone: value.phone.trim() || null,
      whatsapp: value.whatsapp.trim() || null,
      email: value.email.trim() || null,
      note: value.note.trim() || null,
      isPrimary: value.isPrimary,
    };
    this.saving.set(true);
    this.submitError.set(null);
    const current = this.contact();
    const request = current ? this.api.updateContact(this.customerId(), current.id, body) : this.api.createContact(this.customerId(), body);
    request.subscribe({
      next: (saved) => {
        this.saving.set(false);
        this.open.set(false);
        this.saved.emit(saved);
      },
      error: (err: unknown) => {
        this.saving.set(false);
        this.submitError.set(crmMessage(problemOf(err)));
      },
    });
  }
}
