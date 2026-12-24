import { ChangeDetectionStrategy, Component, computed, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { DomSanitizer, SafeResourceUrl } from '@angular/platform-browser';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { WEB_REJECTION_REASON_MAX, type WebOrderDetail } from '@rodasoft/domain';
import {
  ButtonComponent,
  DocTableColumn,
  DocTableComponent,
  EmptyStateIllustratedComponent,
  FieldComponent,
  InputDirective,
  ModalComponent,
  NoteComponent,
  PageHeaderComponent,
  SkeletonComponent,
  StatusPillComponent,
  TextareaDirective,
  ToastService,
} from '@rodasoft/ui';
import { problemOf } from '../../../core/api-error';
import { StoreApi } from '../store-api.service';
import { TRANSFER_STATUS_PILLS } from '../../inventory/transfers/transfers.mapper';
import { formatBs, formatDateTime, FULFILLMENT_LABELS, PAYMENT_METHOD_LABELS, PAYMENT_STATUS_PILLS, storeMessage } from '../store-format';

const COLUMNS: DocTableColumn[] = [
  { key: 'code', label: 'Código', type: 'text', width: '10rem' },
  { key: 'name', label: 'Producto', type: 'text' },
  { key: 'quantity', label: 'Cantidad', type: 'number', width: '6rem' },
  { key: 'price', label: 'Precio', type: 'number', width: '8rem' },
  { key: 'total', label: 'Importe', type: 'number', width: '8rem' },
];

const DOCUMENT_TYPES: Record<number, string> = { 1: 'CI', 2: 'CEX', 3: 'Pasaporte', 4: 'Otro', 5: 'NIT' };

const GATHERING_COLUMNS: DocTableColumn[] = [
  { key: 'code', label: 'Código', type: 'text', width: '10rem' },
  { key: 'name', label: 'Producto', type: 'text' },
  { key: 'ready', label: 'Listo aquí', type: 'number', width: '7rem' },
  { key: 'inTransit', label: 'En camino', type: 'number', width: '7rem' },
  { key: 'elsewhere', label: 'En otra sucursal', type: 'number', width: '9rem' },
  { key: 'missing', label: 'Falta', type: 'number', width: '6rem' },
];

interface Proof {
  url: string;
  safeUrl: SafeResourceUrl;
  isPdf: boolean;
}

/** HU-TIE-01 · a web order: who bought, how to deliver, the receipt, and confirming or rejecting the payment. */
@Component({
  selector: 'rs-web-order-detail-page',
  imports: [
    ButtonComponent,
    DocTableComponent,
    EmptyStateIllustratedComponent,
    FieldComponent,
    InputDirective,
    ModalComponent,
    NoteComponent,
    PageHeaderComponent,
    RouterLink,
    SkeletonComponent,
    StatusPillComponent,
    TextareaDirective,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './web-order-detail.page.html',
  styleUrls: ['../../settings/settings-list.scss', './web-order-detail.page.scss'],
})
export class WebOrderDetailPage {
  private readonly api = inject(StoreApi);
  private readonly route = inject(ActivatedRoute);
  private readonly toast = inject(ToastService);
  private readonly sanitizer = inject(DomSanitizer);
  private readonly destroyRef = inject(DestroyRef);

  protected readonly columns = COLUMNS;
  protected readonly gatheringColumns = GATHERING_COLUMNS;
  protected readonly transferPills = TRANSFER_STATUS_PILLS;
  protected readonly reasonMax = WEB_REJECTION_REASON_MAX;
  protected readonly formatBs = formatBs;
  protected readonly formatDateTime = formatDateTime;
  protected readonly methodLabels = PAYMENT_METHOD_LABELS;
  protected readonly fulfillmentLabels = FULFILLMENT_LABELS;

  protected readonly state = signal<'loading' | 'ready' | 'forbidden' | 'error'>('loading');
  protected readonly errorMessage = signal('');
  protected readonly order = signal<WebOrderDetail | null>(null);
  protected readonly proof = signal<Proof | null>(null);
  protected readonly proofError = signal(false);

  protected readonly confirmOpen = signal(false);
  protected readonly rejectOpen = signal(false);
  protected readonly reference = signal('');
  protected readonly reason = signal('');
  protected readonly reasonMissing = signal(false);
  protected readonly saving = signal(false);

  protected readonly breadcrumbs = computed(() => [
    { label: 'Inicio', link: '/' },
    { label: 'Tienda en línea', link: '/store' },
    { label: 'Pedidos web', link: '/store/orders' },
    { label: this.order()?.number ?? 'Pedido' },
  ]);
  protected readonly pill = computed(() => (this.order() ? PAYMENT_STATUS_PILLS[this.order()!.paymentStatus] : null));
  protected readonly documentLabel = computed(() => {
    const billing = this.order()?.billing;
    if (!billing) return '';
    const complement = billing.complement ? `-${billing.complement}` : '';
    return `${DOCUMENT_TYPES[billing.documentType] ?? 'Documento'} ${billing.documentNumber}${complement}`;
  });
  protected readonly rows = computed(() =>
    (this.order()?.lines ?? []).map((line) => ({
      id: line.productId,
      label: line.code,
      cells: { code: line.code, name: line.name, quantity: line.quantity, price: formatBs(line.unitPrice), total: formatBs(line.lineTotal) },
    })),
  );

  protected readonly gathering = computed(() => this.order()?.gathering ?? null);
  protected readonly gatheringRows = computed(() =>
    (this.gathering()?.lines ?? []).map((line) => ({
      id: line.productId,
      label: line.code,
      cells: {
        code: line.code,
        name: line.name,
        ready: `${line.ready} de ${line.quantity}`,
        inTransit: line.inTransit,
        elsewhere: line.elsewhere,
        missing: line.missing,
      },
    })),
  );
  /** Units no draft covers yet, in a branch the user may send from. */
  protected readonly canCreateTransfers = computed(
    () =>
      this.order()?.paymentStatus === 'CONFIRMED' &&
      (this.gathering()?.sources.some((s) => s.canTransfer && s.lines.some((l) => l.quantity > l.drafted)) ?? false),
  );
  protected readonly hasMissing = computed(() => this.gathering()?.lines.some((line) => line.missing > 0) ?? false);

  constructor() {
    this.destroyRef.onDestroy(() => this.releaseProof());
    this.load();
  }

  protected load() {
    this.state.set('loading');
    this.api
      .order(this.route.snapshot.paramMap.get('id') ?? '')
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (order) => {
          this.order.set(order);
          this.state.set('ready');
          this.loadProof(order);
        },
        error: (err: unknown) => {
          const problem = problemOf(err);
          this.errorMessage.set(storeMessage(problem));
          this.state.set(problem.status === 403 ? 'forbidden' : 'error');
        },
      });
  }

  protected loadProof(order: WebOrderDetail) {
    this.releaseProof();
    this.proofError.set(false);
    if (!order.proof) return;
    const isPdf = order.proof.contentType === 'application/pdf';
    this.api
      .proof(order.id)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (blob) => {
          const url = URL.createObjectURL(blob);
          // our own object URL of bytes the API served to this session, never a text from the buyer
          this.proof.set({ url, safeUrl: this.sanitizer.bypassSecurityTrustResourceUrl(url), isPdf });
        },
        error: () => this.proofError.set(true),
      });
  }

  protected openConfirm() {
    this.reference.set('');
    this.confirmOpen.set(true);
  }

  protected openReject() {
    this.reason.set('');
    this.reasonMissing.set(false);
    this.rejectOpen.set(true);
  }

  protected confirm() {
    const order = this.order();
    if (!order || this.saving()) return;
    this.saving.set(true);
    this.api.confirmPayment(order.id, this.reference().trim() || null).subscribe({
      next: (updated) => this.decided(updated, `Pago del pedido ${updated.number} confirmado.`),
      error: (err: unknown) => this.failed(err),
    });
  }

  protected reject() {
    const order = this.order();
    const reason = this.reason().trim();
    if (!order || this.saving()) return;
    if (reason.length < 3) {
      this.reasonMissing.set(true);
      return;
    }
    this.saving.set(true);
    this.api.rejectPayment(order.id, reason).subscribe({
      next: (updated) => this.decided(updated, `Pago del pedido ${updated.number} rechazado. El stock volvió a estar disponible.`),
      error: (err: unknown) => this.failed(err),
    });
  }

  protected createTransfers() {
    this.gather((id) => this.api.createOrderTransfers(id), 'Transferencias creadas como borrador. Cada sucursal de origen las envía.');
  }

  protected findStock() {
    this.gather((id) => this.api.findOrderStock(id), 'Encontramos stock para las unidades que faltaban.');
  }

  private gather(call: (id: string) => ReturnType<StoreApi['order']>, message: string) {
    const order = this.order();
    if (!order || this.saving()) return;
    this.saving.set(true);
    call(order.id).subscribe({
      next: (updated) => this.decided(updated, message),
      error: (err: unknown) => this.failed(err),
    });
  }

  private decided(updated: WebOrderDetail, message: string) {
    this.order.set(updated);
    this.saving.set(false);
    this.confirmOpen.set(false);
    this.rejectOpen.set(false);
    this.toast.success(message);
  }

  /** Somebody else may have decided it first: show the order as it is now. */
  private failed(err: unknown) {
    this.saving.set(false);
    this.confirmOpen.set(false);
    this.rejectOpen.set(false);
    this.toast.danger(storeMessage(problemOf(err)));
    this.load();
  }

  private releaseProof() {
    const current = this.proof();
    if (current) URL.revokeObjectURL(current.url);
    this.proof.set(null);
  }
}
