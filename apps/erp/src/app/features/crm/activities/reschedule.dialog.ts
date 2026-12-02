import { ChangeDetectionStrategy, Component, effect, inject, input, model, output, signal, untracked } from '@angular/core';
import { ButtonComponent, FieldComponent, InputDirective, ModalComponent, NoteComponent } from '@rodasoft/ui';
import { problemOf } from '../../../core/api-error';
import { CrmApi } from '../crm-api.service';
import { addDays, crmMessage, laPazIso, todayLaPaz } from '../crm-format';

/**
 * "Reprogramar" (HU-CRM-10): moves the selected overdue activities to a new day and time. Their reminder goes out again on the new day.
 */
@Component({
  selector: 'rs-reschedule-dialog',
  imports: [ButtonComponent, FieldComponent, InputDirective, ModalComponent, NoteComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './reschedule.dialog.html',
  styleUrl: './reschedule.dialog.scss',
})
export class RescheduleDialog {
  private readonly api = inject(CrmApi);

  readonly open = model(false);
  /** The activities to move. */
  readonly ids = input<readonly string[]>([]);
  readonly rescheduled = output<number>();

  protected readonly minDay = todayLaPaz();
  protected readonly day = signal('');
  protected readonly time = signal('09:00');
  protected readonly submitted = signal(false);
  protected readonly saving = signal(false);
  protected readonly submitError = signal<string | null>(null);

  constructor() {
    // every time the dialog opens it starts clean, proposing tomorrow
    effect(() => {
      if (!this.open()) return;
      untracked(() => {
        this.day.set(addDays(todayLaPaz(), 1));
        this.time.set('09:00');
        this.submitted.set(false);
        this.saving.set(false);
        this.submitError.set(null);
      });
    });
  }

  protected submit() {
    if (this.saving()) return;
    this.submitted.set(true);
    if (!this.day() || this.ids().length === 0) return;
    this.saving.set(true);
    this.submitError.set(null);
    this.api.reschedule({ ids: [...this.ids()], scheduledAt: laPazIso(this.day(), this.time()) }).subscribe({
      next: (result) => {
        this.saving.set(false);
        this.open.set(false);
        this.rescheduled.emit(result.rescheduled);
      },
      error: (err: unknown) => {
        this.saving.set(false);
        this.submitError.set(crmMessage(problemOf(err)));
      },
    });
  }
}
