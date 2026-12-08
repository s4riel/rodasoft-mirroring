import { DOCUMENT } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, DestroyRef, inject, OnInit, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute } from '@angular/router';
import type { PurchaseOrderDetail } from '@rodasoft/domain';
import { ButtonComponent, EmptyStateIllustratedComponent, ReceiptComponent, SkeletonComponent } from '@rodasoft/ui';
import { problemOf } from '../../../core/api-error';
import { orderDocument, purchasingMessage } from '../purchasing-format';
import { PurchaseOrdersApi } from './orders-api.service';

type LoadState = 'loading' | 'ready' | 'forbidden' | 'error';

/**
 * The printed copy of a purchase order (CO-06 "Imprimir"), opened in its own tab. It draws the order with `rs-receipt` on letter
 * paper and opens the print dialog, where the user picks "Guardar como PDF". Outside the ERP shell.
 */
@Component({
  selector: 'rs-purchase-order-print-page',
  imports: [ButtonComponent, EmptyStateIllustratedComponent, ReceiptComponent, SkeletonComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './order-print.page.html',
  styleUrl: './order-print.page.scss',
})
export class PurchaseOrderPrintPage implements OnInit {
  private readonly route = inject(ActivatedRoute);
  private readonly api = inject(PurchaseOrdersApi);
  private readonly doc = inject(DOCUMENT);
  private readonly destroyRef = inject(DestroyRef);

  protected readonly state = signal<LoadState>('loading');
  protected readonly order = signal<PurchaseOrderDetail | null>(null);
  protected readonly errorText = signal('');
  protected readonly document = computed(() => {
    const order = this.order();
    return order ? orderDocument(order) : null;
  });

  ngOnInit() {
    this.load();
  }

  protected load() {
    this.state.set('loading');
    this.api
      .detail(this.route.snapshot.paramMap.get('id') ?? '')
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (order) => {
          this.order.set(order);
          this.state.set('ready');
          // the order is drawn before the print dialog opens
          setTimeout(() => this.print());
        },
        error: (err: unknown) => {
          const problem = problemOf(err);
          this.errorText.set(purchasingMessage(problem));
          this.state.set(problem.status === 403 ? 'forbidden' : 'error');
        },
      });
  }

  protected print() {
    this.doc.defaultView?.print();
  }
}
