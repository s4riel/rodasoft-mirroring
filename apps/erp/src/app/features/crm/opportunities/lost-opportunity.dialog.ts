import { ChangeDetectionStrategy, Component, effect, input, model, output, signal, untracked } from '@angular/core';
import { OPPORTUNITY_LOST_COMMENT_MAX, OPPORTUNITY_LOST_REASONS, type OpportunityLostReason } from '@rodasoft/domain';
import { ButtonComponent, FieldComponent, FilterChipComponent, ModalComponent, NoteComponent, TextareaDirective } from '@rodasoft/ui';
import { LOST_REASON_LABEL } from '../crm-format';

/** What the dialog hands back: the reason and the comment of the loss. */
export interface LostOpportunityResult {
  reason: OpportunityLostReason;
  comment: string | null;
}

/**
 * "Marcar como perdida" (HU-CRM-09): the reason is required (Precio, Plazo de entrega, Eligió otra marca, Otro) and the comment is optional. The
 * dialog only collects them; the screen moves the opportunity, so cancelling leaves it where it was.
 */
@Component({
  selector: 'rs-lost-opportunity-dialog',
  imports: [ButtonComponent, FieldComponent, FilterChipComponent, ModalComponent, NoteComponent, TextareaDirective],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './lost-opportunity.dialog.html',
  styleUrl: './lost-opportunity.dialog.scss',
})
export class LostOpportunityDialog {
  readonly open = model(false);
  /** "OP-0004 · Minera Andina", for the summary line. */
  readonly label = input('');
  readonly busy = input(false);
  readonly confirmed = output<LostOpportunityResult>();

  protected readonly reasons = OPPORTUNITY_LOST_REASONS;
  protected readonly labels = LOST_REASON_LABEL;
  protected readonly commentMax = OPPORTUNITY_LOST_COMMENT_MAX;
  protected readonly reason = signal<OpportunityLostReason | null>(null);
  protected readonly comment = signal('');
  protected readonly submitted = signal(false);

  constructor() {
    // every time the dialog opens it starts clean
    effect(() => {
      if (!this.open()) return;
      untracked(() => {
        this.reason.set(null);
        this.comment.set('');
        this.submitted.set(false);
      });
    });
  }

  protected confirm() {
    this.submitted.set(true);
    const reason = this.reason();
    if (!reason || this.busy()) return;
    this.confirmed.emit({ reason, comment: this.comment().trim() || null });
  }
}
