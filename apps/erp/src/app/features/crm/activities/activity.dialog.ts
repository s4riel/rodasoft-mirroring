import { ChangeDetectionStrategy, Component, computed, effect, inject, input, model, output, signal, untracked } from '@angular/core';
import { whatsappLink, type ActivityItem, type CrmActivityType, type CustomerContactItem, type SaveCrmActivityInput } from '@rodasoft/domain';
import { ButtonComponent, FieldComponent, FilterChipComponent, InputDirective, ModalComponent, NoteComponent, SelectComponent, SwitchComponent, TextareaDirective } from '@rodasoft/ui';
import type { SelectOption } from '@rodasoft/ui';
import { problemOf } from '../../../core/api-error';
import { CrmApi } from '../crm-api.service';
import { ACTIVITY_LABEL, ACTIVITY_OPTIONS, addDays, crmMessage, laPazIso, todayLaPaz } from '../crm-format';

type When = 'DONE' | 'SCHEDULED';

/**
 * CR-07 · "Registrar actividad" (HU-CRM-03): the type (Llamada, Visita, Correo, WhatsApp), the customer, the contact and the opportunity, and
 * what happened. It also schedules one for later, and completes a scheduled one (the `activity` input) recording its result; either way it
 * can schedule the next one ("Programar siguiente"). A WhatsApp activity is an individual chat: the dialog opens it in `wa.me`, it sends nothing.
 */
@Component({
  selector: 'rs-activity-dialog',
  imports: [ButtonComponent, FieldComponent, FilterChipComponent, InputDirective, ModalComponent, NoteComponent, SelectComponent, SwitchComponent, TextareaDirective],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './activity.dialog.html',
  styleUrl: './activity.dialog.scss',
})
export class ActivityDialog {
  private readonly api = inject(CrmApi);

  readonly open = model(false);
  /** The customer the activity is about; without it the dialog offers a list. */
  readonly customerId = input<string | null>(null);
  readonly opportunityId = input<string | null>(null);
  /** A scheduled activity to complete; null to log or schedule a new one. */
  readonly activity = input<ActivityItem | null>(null);
  readonly saved = output<ActivityItem>();

  protected readonly types = ACTIVITY_OPTIONS;
  protected readonly typeLabels = ACTIVITY_LABEL;
  protected readonly minDay = todayLaPaz();

  protected readonly type = signal<CrmActivityType>('CALL');
  protected readonly when = signal<When>('DONE');
  protected readonly customer = signal<string | null>(null);
  protected readonly contact = signal<string | null>(null);
  protected readonly note = signal('');
  protected readonly result = signal('');
  protected readonly day = signal('');
  protected readonly time = signal('09:00');
  protected readonly planNext = signal(false);
  protected readonly nextDay = signal('');
  protected readonly nextTime = signal('09:00');
  protected readonly nextNote = signal('');

  protected readonly customers = signal<SelectOption<string>[]>([]);
  protected readonly contacts = signal<CustomerContactItem[]>([]);
  protected readonly submitted = signal(false);
  protected readonly saving = signal(false);
  protected readonly submitError = signal<string | null>(null);

  protected readonly completing = computed(() => this.activity() !== null);
  protected readonly contactOptions = computed<SelectOption<string>[]>(() => this.contacts().map((item) => ({ value: item.id, label: item.isPrimary ? `${item.name} (principal)` : item.name })));
  protected readonly fixedCustomer = computed(() => this.activity()?.customerId ?? this.customerId());
  protected readonly needsResult = computed(() => this.completing() || this.when() === 'DONE');

  protected readonly errors = computed<Record<string, string>>(() => {
    if (!this.submitted()) return {};
    const errors: Record<string, string> = {};
    if (!this.fixedCustomer() && !this.customer()) errors['customer'] = 'Elige el cliente.';
    if (this.needsResult() && !this.result().trim()) errors['result'] = 'Escribe qué pasó: es obligatorio.';
    if (!this.completing() && this.when() === 'SCHEDULED' && !this.day()) errors['day'] = 'Elige el día.';
    if (this.planNext() && !this.nextDay()) errors['nextDay'] = 'Elige el día de la siguiente actividad.';
    return errors;
  });

  constructor() {
    // every time the dialog opens it starts clean, from the activity it completes or from the customer it is about
    effect(() => {
      if (!this.open()) return;
      untracked(() => {
        const activity = this.activity();
        this.type.set(activity?.type ?? 'CALL');
        this.when.set('DONE');
        this.customer.set(null);
        this.contact.set(activity?.contactId ?? null);
        this.note.set(activity?.note ?? '');
        this.result.set('');
        this.day.set(addDays(todayLaPaz(), 1));
        this.time.set('09:00');
        this.planNext.set(false);
        this.nextDay.set(addDays(todayLaPaz(), 3));
        this.nextTime.set('09:00');
        this.nextNote.set('');
        this.submitted.set(false);
        this.saving.set(false);
        this.submitError.set(null);
        this.contacts.set([]);
        const fixed = this.fixedCustomer();
        if (fixed) this.loadContacts(fixed);
        else this.loadCustomers();
      });
    });
  }

  private loadCustomers() {
    this.api.customers({ pageSize: 100 }).subscribe({
      next: (list) => this.customers.set(list.items.map((item) => ({ value: item.id, label: `${item.code} · ${item.name}` }))),
      error: () => undefined,
    });
  }

  private loadContacts(customerId: string) {
    this.api.contacts(customerId).subscribe({ next: (contacts) => this.contacts.set(contacts), error: () => this.contacts.set([]) });
  }

  protected setCustomer(value: unknown) {
    const id = value ? String(value) : null;
    this.customer.set(id);
    this.contact.set(null);
    this.contacts.set([]);
    if (id) this.loadContacts(id);
  }

  protected setWhen(value: When) {
    this.when.set(value);
  }

  protected cancel() {
    if (!this.saving()) this.open.set(false);
  }

  protected submit() {
    if (this.saving()) return;
    this.submitted.set(true);
    if (Object.keys(this.errors()).length > 0) return;
    const next = this.planNext() ? { day: this.nextDay(), time: this.nextTime(), note: this.nextNote().trim() || null } : null;
    this.saving.set(true);
    this.submitError.set(null);
    const activity = this.activity();
    const request = activity
      ? this.api.completeActivity(activity.id, { result: this.result().trim(), next })
      : this.api.createActivity(this.createBody(next));
    request.subscribe({
      next: (saved) => {
        this.saving.set(false);
        this.open.set(false);
        this.openWhatsapp(saved);
        this.saved.emit(saved);
      },
      error: (err: unknown) => {
        this.saving.set(false);
        this.submitError.set(crmMessage(problemOf(err)));
      },
    });
  }

  private createBody(next: SaveCrmActivityInput['next']): SaveCrmActivityInput {
    const scheduled = this.when() === 'SCHEDULED';
    return {
      type: this.type(),
      customerId: (this.fixedCustomer() ?? this.customer()) as string,
      contactId: this.contact(),
      opportunityId: this.opportunityId(),
      note: this.note().trim() || null,
      ...(scheduled ? { scheduledAt: laPazIso(this.day(), this.time()) } : { result: this.result().trim() }),
      next,
    };
  }

  /** A WhatsApp activity opens the individual chat of the contact: the person writes it, the system sends nothing (decision #64). */
  private openWhatsapp(saved: ActivityItem) {
    if (saved.type !== 'WHATSAPP' || !saved.contactWhatsapp || saved.completedAt) return;
    const link = whatsappLink(saved.contactWhatsapp);
    if (link) window.open(link, '_blank', 'noopener');
  }
}
