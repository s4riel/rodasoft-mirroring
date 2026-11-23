import { ChangeDetectionStrategy, Component, computed, DestroyRef, effect, inject, input, model, output, signal, untracked } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ORDER_DECISION_COMMENT_MAX, validateOrderDecision, type OrderDecision, type PurchaseOrderDetail } from '@rodasoft/domain';
import {
  ButtonComponent,
  FieldComponent,
  ModalComponent,
  NoteComponent,
  RadioCardComponent,
  RadioCardGroupComponent,
  TextareaDirective,
} from '@rodasoft/ui';
import { problemOf } from '../../../core/api-error';
import { formatMoney, purchasingMessage } from '../purchasing-format';
import { PurchaseOrdersApi } from './orders-api.service';

/** What the dialog tells the page: the order as it is now, and the decision that was taken. */
export interface OrderDecisionResult {
  order: PurchaseOrderDetail;
  decision: OrderDecision;
}

/**
 * CO-07 · Management decides an order that waits for approval: "Aprobar", "Observar" (back to the draft) or "Rechazar". The modal
 * shows the supplier, the total and the number of products. The comment is required to query or reject; the same rule
 * (`validateOrderDecision`) runs on the server.
 */
@Component({
  selector: 'rs-order-decision-dialog',
  imports: [ButtonComponent, FieldComponent, ModalComponent, NoteComponent, RadioCardComponent, RadioCardGroupComponent, TextareaDirective],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './order-decision.dialog.html',
  styleUrl: './order-decision.dialog.scss',
})
export class OrderDecisionDialog {
  private readonly api = inject(PurchaseOrdersApi);
  private readonly destroyRef = inject(DestroyRef);

  readonly open = model(false);
  readonly order = input.required<PurchaseOrderDetail>();
  readonly decided = output<OrderDecisionResult>();

  protected readonly commentMax = ORDER_DECISION_COMMENT_MAX;
  protected readonly decision = signal<OrderDecision>('APPROVE');
  protected readonly comment = signal('');
  protected readonly submitted = signal(false);
  protected readonly saving = signal(false);
  protected readonly submitError = signal<string | null>(null);

  protected readonly pieces = computed(() => this.order().lines.reduce((sum, line) => sum + line.quantity, 0));
  protected readonly totalText = computed(() => formatMoney(this.order().total, this.order().currency));
  protected readonly commentLabel = computed(() => (this.decision() === 'APPROVE' ? 'Comentario (opcional)' : 'Comentario (obligatorio)'));
  protected readonly commentError = computed(() => {
    if (!this.submitted()) return '';
    const errors = validateOrderDecision({ decision: this.decision(), comment: this.comment() });
    return errors.some((error) => error.field === 'comment' && error.error === 'REQUIRED') ? 'Escribe el motivo: Compras lo va a leer.' : '';
  });
  protected readonly confirmLabel = computed(() => ({ APPROVE: 'Aprobar orden', QUERY: 'Observar orden', REJECT: 'Rechazar orden' })[this.decision()]);

  constructor() {
    // every time the dialog opens it starts clean
    effect(() => {
      if (this.open()) {
        untracked(() => {
          this.decision.set('APPROVE');
          this.comment.set('');
          this.submitted.set(false);
          this.saving.set(false);
          this.submitError.set(null);
        });
      }
    });
  }

  protected setDecision(value: unknown) {
    if (value === 'APPROVE' || value === 'QUERY' || value === 'REJECT') this.decision.set(value);
  }

  protected cancel() {
    if (!this.saving()) this.open.set(false);
  }

  protected submit() {
    if (this.saving()) return;
    this.submitted.set(true);
    const decision = this.decision();
    const comment = this.comment().trim();
    if (validateOrderDecision({ decision, comment }).length > 0) return;
    this.saving.set(true);
    this.submitError.set(null);
    this.api
      .decide(this.order().id, { decision, comment: comment || null, expectedUpdatedAt: this.order().updatedAt })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (order) => {
          this.saving.set(false);
          this.open.set(false);
          this.decided.emit({ order, decision });
        },
        error: (err: unknown) => {
          this.saving.set(false);
          this.submitError.set(purchasingMessage(problemOf(err)));
        },
      });
  }
}
