import { ChangeDetectionStrategy, Component, computed, DestroyRef, effect, inject, input, model, output, signal, untracked } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { isEmailValid, sendNeedsEmail, type PurchaseOrderDetail, type PurchaseOrderSendVia } from '@rodasoft/domain';
import { ButtonComponent, FieldComponent, InputDirective, ModalComponent, NoteComponent, RadioComponent, RadioGroupComponent } from '@rodasoft/ui';
import { problemOf } from '../../../core/api-error';
import { purchasingMessage } from '../purchasing-format';
import { PurchaseOrdersApi } from './orders-api.service';

export interface OrderSendResult {
  order: PurchaseOrderDetail;
  via: PurchaseOrderSendVia;
}

/**
 * CO-08 · Send the approved order to the supplier: "Correo", "Impresión" or "Correo e impresión". The e-mail starts as the one of
 * the supplier's file and can be changed. Printing opens the print page of the order (the page does it with the result).
 */
@Component({
  selector: 'rs-order-send-dialog',
  imports: [ButtonComponent, FieldComponent, InputDirective, ModalComponent, NoteComponent, RadioComponent, RadioGroupComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './order-send.dialog.html',
  styleUrl: './order-send.dialog.scss',
})
export class OrderSendDialog {
  private readonly api = inject(PurchaseOrdersApi);
  private readonly destroyRef = inject(DestroyRef);

  readonly open = model(false);
  readonly order = input.required<PurchaseOrderDetail>();
  readonly sent = output<OrderSendResult>();

  protected readonly via = signal<PurchaseOrderSendVia>('EMAIL');
  protected readonly email = signal('');
  protected readonly submitted = signal(false);
  protected readonly saving = signal(false);
  protected readonly submitError = signal<string | null>(null);

  protected readonly needsEmail = computed(() => sendNeedsEmail(this.via()));
  protected readonly emailError = computed(() => {
    if (!this.submitted() || !this.needsEmail()) return '';
    const value = this.email().trim();
    if (!value) return 'Escribe el correo del proveedor.';
    return isEmailValid(value) ? '' : 'El correo no es válido.';
  });

  constructor() {
    // every time the dialog opens it starts with the e-mail of the supplier
    effect(() => {
      if (this.open()) {
        untracked(() => {
          this.via.set('EMAIL');
          this.email.set(this.order().supplierEmail ?? '');
          this.submitted.set(false);
          this.saving.set(false);
          this.submitError.set(null);
        });
      }
    });
  }

  protected setVia(value: unknown) {
    if (value === 'EMAIL' || value === 'PRINT' || value === 'BOTH') this.via.set(value);
  }

  protected cancel() {
    if (!this.saving()) this.open.set(false);
  }

  protected submit() {
    if (this.saving()) return;
    this.submitted.set(true);
    if (this.emailError()) return;
    const via = this.via();
    this.saving.set(true);
    this.submitError.set(null);
    this.api
      .send(this.order().id, { via, email: this.needsEmail() ? this.email().trim() : null, expectedUpdatedAt: this.order().updatedAt })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (order) => {
          this.saving.set(false);
          this.open.set(false);
          this.sent.emit({ order, via });
        },
        error: (err: unknown) => {
          this.saving.set(false);
          this.submitError.set(purchasingMessage(problemOf(err)));
        },
      });
  }
}
