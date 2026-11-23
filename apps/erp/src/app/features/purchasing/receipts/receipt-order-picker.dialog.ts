import { ChangeDetectionStrategy, Component, DestroyRef, effect, inject, model, output, signal, untracked } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import type { ReceivableOrder } from '@rodasoft/domain';
import { ButtonComponent, EmptyStateComponent, ModalComponent, NoteComponent, SkeletonComponent, StatusPillComponent } from '@rodasoft/ui';
import { problemOf } from '../../../core/api-error';
import { formatDay, ORDER_STATUS_PILLS, purchasingMessage } from '../purchasing-format';
import { GoodsReceiptsApi } from './receipts-api.service';

type LoadState = 'loading' | 'ready' | 'error';

/**
 * "Nueva recepción" (CO-09): the orders that can receive goods now, to choose the one that arrived. Choosing one hands its id to the
 * page, which opens the form with `?orderId=`. The list is read again every time the dialog opens.
 */
@Component({
  selector: 'rs-receipt-order-picker-dialog',
  imports: [ButtonComponent, EmptyStateComponent, ModalComponent, NoteComponent, SkeletonComponent, StatusPillComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './receipt-order-picker.dialog.html',
  styleUrl: './receipt-order-picker.dialog.scss',
})
export class ReceiptOrderPickerDialog {
  private readonly api = inject(GoodsReceiptsApi);
  private readonly destroyRef = inject(DestroyRef);

  readonly open = model(false);
  readonly picked = output<string>();

  protected readonly state = signal<LoadState>('loading');
  protected readonly errorMessage = signal('');
  protected readonly orders = signal<ReceivableOrder[]>([]);

  protected readonly formatDay = formatDay;
  protected readonly pills = ORDER_STATUS_PILLS;

  constructor() {
    effect(() => {
      if (this.open()) untracked(() => this.load());
    });
  }

  protected load() {
    this.state.set('loading');
    this.api
      .receivableOrders()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (result) => {
          this.orders.set(result.items);
          this.state.set('ready');
        },
        error: (err: unknown) => {
          this.errorMessage.set(purchasingMessage(problemOf(err)));
          this.state.set('error');
        },
      });
  }

  protected pick(order: ReceivableOrder) {
    this.open.set(false);
    this.picked.emit(order.id);
  }
}
