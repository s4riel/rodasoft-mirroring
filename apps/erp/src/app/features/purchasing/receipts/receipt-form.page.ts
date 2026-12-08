import { ChangeDetectionStrategy, Component, computed, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { Decimal, GOODS_RECEIPT_NOTES_MAX, MONEY_SCALE, PURCHASE_ORDER_MAX_QUANTITY, receiptDifferences, receiptLineValue, type GoodsReceiptFormContext } from '@rodasoft/domain';
import {
  ButtonComponent,
  DocTableCellDirective,
  DocTableColumn,
  DocTableComponent,
  EmptyStateIllustratedComponent,
  FieldComponent,
  InputDirective,
  NoteComponent,
  NumericInputDirective,
  PageHeaderComponent,
  SkeletonComponent,
  TextareaDirective,
  ToastOutletComponent,
  ToastService,
} from '@rodasoft/ui';
import { problemOf } from '../../../core/api-error';
import { formatDay, formatMoney, purchasingMessage } from '../purchasing-format';
import { GoodsReceiptsApi } from './receipts-api.service';

type LoadState = 'loading' | 'ready' | 'forbidden' | 'error';

const COLUMNS: DocTableColumn[] = [
  { key: 'code', label: 'Código', type: 'code', width: '10rem' },
  { key: 'name', label: 'Producto', type: 'text' },
  { key: 'ordered', label: 'Ordenado', type: 'number', width: '8rem' },
  { key: 'received', label: 'Recibido', type: 'custom', align: 'end', width: '9rem' },
  { key: 'difference', label: 'Diferencia', type: 'number', width: '8rem' },
];

const signed = (value: number): string => (value > 0 ? `+${value}` : value < 0 ? `−${-value}` : '0');

/**
 * CO-10 · New receipt and CO-11 · receipt with differences. The order comes in `?orderId=`; each line asks for the pieces that
 * arrived (they start as everything pending) and shows the difference live. When every difference is 0 the banner says "Todo
 * coincide con la orden"; a receipt that is short is refused: there are no partial receipts, one receipt brings the whole order.
 * The destination is the warehouse of the order: it is shown, not chosen.
 */
@Component({
  selector: 'rs-receipt-form-page',
  imports: [
    ButtonComponent,
    DocTableCellDirective,
    DocTableComponent,
    EmptyStateIllustratedComponent,
    FieldComponent,
    InputDirective,
    NoteComponent,
    NumericInputDirective,
    PageHeaderComponent,
    RouterLink,
    SkeletonComponent,
    TextareaDirective,
    ToastOutletComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './receipt-form.page.html',
  styleUrl: './receipt-form.page.scss',
})
export class ReceiptFormPage {
  private readonly api = inject(GoodsReceiptsApi);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly toast = inject(ToastService);
  private readonly destroyRef = inject(DestroyRef);

  private readonly orderId = this.route.snapshot.queryParamMap.get('orderId') ?? '';

  protected readonly columns = COLUMNS;
  protected readonly notesMax = GOODS_RECEIPT_NOTES_MAX;
  protected readonly formatDay = formatDay;
  protected readonly state = signal<LoadState>('loading');
  protected readonly errorMessage = signal('');
  protected readonly context = signal<GoodsReceiptFormContext | null>(null);
  /** What the user typed per order line: a half-typed number never breaks the screen. */
  protected readonly typed = signal<Record<string, string>>({});
  protected readonly notes = signal('');
  protected readonly saving = signal(false);
  protected readonly submitError = signal<string | null>(null);

  protected readonly breadcrumbs = computed(() => [
    { label: 'Inicio', link: '/' },
    { label: 'Compras', link: '/purchasing' },
    { label: 'Recepción', link: '/purchasing/receipts' },
    { label: 'Nueva recepción' },
  ]);

  /** The pieces of each line as numbers; `null` when what was typed is not a whole number in range. */
  private readonly received = computed(() => {
    const context = this.context();
    if (!context) return [] as (number | null)[];
    return context.lines.map((line) => {
      const text = (this.typed()[line.orderItemId] ?? '').trim();
      if (!/^\d{1,7}$/.test(text)) return null;
      const value = Number(text);
      return value <= PURCHASE_ORDER_MAX_QUANTITY ? value : null;
    });
  });
  protected readonly differences = computed(() => {
    const context = this.context();
    return receiptDifferences((context?.lines ?? []).map((line, i) => ({ pending: line.pending, received: this.received()[i] ?? 0 })));
  });
  protected readonly invalidLines = computed(() => (this.context()?.lines ?? []).map((line, i) => this.received()[i] === null || (this.received()[i] as number) > line.pending));
  protected readonly anyInvalid = computed(() => this.invalidLines().some(Boolean));
  protected readonly nothingReceived = computed(() => this.received().every((value) => value === 0 || value === null));
  protected readonly partialRefused = computed(() => this.differences().shortfallPieces > 0);
  protected readonly canConfirm = computed(() => !this.saving() && !this.anyInvalid() && !this.nothingReceived() && !this.partialRefused());

  protected readonly rows = computed(() =>
    (this.context()?.lines ?? []).map((line, i) => ({
      id: line.orderItemId,
      label: line.code,
      cells: { code: line.code, name: line.name, ordered: line.pending, received: null, difference: signed(this.differences().lines[i]?.difference ?? 0) },
    })),
  );
  protected readonly totalText = computed(() => {
    const context = this.context();
    if (!context) return '';
    const value = context.lines.reduce((sum, line, i) => sum.add(Decimal.of(receiptLineValue(this.received()[i] ?? 0, line.unitCost))), Decimal.zero(MONEY_SCALE));
    return formatMoney(value.toString(), context.order.currency);
  });

  constructor() {
    this.load();
  }

  protected load() {
    this.state.set('loading');
    if (!this.orderId) {
      this.errorMessage.set('Elige la orden desde la lista de recepciones.');
      this.state.set('error');
      return;
    }
    this.api
      .formContext(this.orderId)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (context) => {
          this.context.set(context);
          // every line starts as fully received: the user only types what differs
          this.typed.set(Object.fromEntries(context.lines.map((line) => [line.orderItemId, String(line.pending)])));
          this.state.set('ready');
        },
        error: (err: unknown) => {
          const problem = problemOf(err);
          this.errorMessage.set(purchasingMessage(problem));
          this.state.set(problem.status === 403 ? 'forbidden' : 'error');
        },
      });
  }

  protected setReceived(orderItemId: string, text: string) {
    this.typed.update((current) => ({ ...current, [orderItemId]: text }));
    this.submitError.set(null);
  }

  protected typedOf(orderItemId: string): string {
    return this.typed()[orderItemId] ?? '';
  }

  protected invalidOf(orderItemId: string): boolean {
    const index = (this.context()?.lines ?? []).findIndex((line) => line.orderItemId === orderItemId);
    return this.invalidLines()[index] ?? false;
  }

  protected cancel() {
    void this.router.navigate(['/purchasing/receipts']);
  }

  protected confirm() {
    const context = this.context();
    if (!context || !this.canConfirm()) return;
    this.saving.set(true);
    this.submitError.set(null);
    this.api
      .create({
        purchaseOrderId: context.order.id,
        notes: this.notes().trim() || null,
        lines: context.lines.map((line, i) => ({ orderItemId: line.orderItemId, received: this.received()[i] ?? 0 })),
      })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (receipt) => {
          this.saving.set(false);
          this.toast.success(`Recepción ${receipt.number} confirmada`);
          void this.router.navigate(['/purchasing/receipts', receipt.id]);
        },
        error: (err: unknown) => {
          this.saving.set(false);
          this.submitError.set(purchasingMessage(problemOf(err)));
        },
      });
  }
}
