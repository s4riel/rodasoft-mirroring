import { DOCUMENT, Location, NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, DestroyRef, effect, ElementRef, inject, input, signal, untracked, viewChild } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Meta } from '@angular/platform-browser';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { Decimal, type StoreOrderView } from '@rodasoft/domain';
import {
  ButtonComponent,
  CopyFieldComponent,
  FileDropzoneComponent,
  FileItemComponent,
  GlassPanelComponent,
  IconComponent,
  OrderSummaryComponent,
  StatusTimelineComponent,
  StoreStateComponent,
  ToastService,
  WorkshopSceneComponent,
  type OrderSummaryLine,
  type OrderSummaryRow,
} from '@rodasoft/ui';
import { injectStoreWhatsapp } from '../../core/store-whatsapp';
import { formatDeadline, orderHeadline, orderTimeline, timeLeft } from '../../order/order-presentation';
import { orderLink, tokenFromFragment } from '../../order/order-tokens';
import { OrderStore } from '../../order/order.store';
import { PROOF_ACCEPT } from '../../order/proof-file';
import { OrderApi } from '../../data-access/order.api';

/** how often a waiting order is asked again while the tab is on screen (the API allows 60 a minute) */
export const POLL_MS = 60_000;
/** returning to the tab does not ask again sooner than this */
export const FOCUS_GAP_MS = 10_000;
const CLOCK_MS = 30_000;

const money = (amount: string): string => Decimal.of(amount).format();

const EXTENSIONS: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };

/** HU-WEB-11, 20 · One order as its buyer sees it (`/pedido/:code`): how to pay, the receipt and where it stands. */
@Component({
  selector: 'rs-order-page',
  imports: [
    NgTemplateOutlet,
    RouterLink,
    ButtonComponent,
    CopyFieldComponent,
    FileDropzoneComponent,
    FileItemComponent,
    GlassPanelComponent,
    IconComponent,
    OrderSummaryComponent,
    StatusTimelineComponent,
    StoreStateComponent,
    WorkshopSceneComponent,
  ],
  providers: [OrderStore],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './order.page.html',
  styleUrl: './order.page.scss',
})
export class OrderPage {
  /** route parameter */
  readonly code = input.required<string>();

  protected readonly store = inject(OrderStore);
  private readonly api = inject(OrderApi);
  private readonly route = inject(ActivatedRoute);
  private readonly location = inject(Location);
  private readonly document = inject(DOCUMENT);
  private readonly toasts = inject(ToastService);
  /** only the order number goes into the message, never the token */
  protected readonly whatsapp = injectStoreWhatsapp(() => `Hola Rodalaser, escribo por mi pedido ${this.code()}.`);

  protected readonly accept = PROOF_ACCEPT;
  protected readonly now = signal(Date.now());
  protected readonly qrUrl = signal('');
  protected readonly qrName = signal('qr-de-pago');
  protected readonly qrFailed = signal(false);
  private lastAsked = 0;
  private qrLoading = false;
  private readonly destroyRef = inject(DestroyRef);
  private readonly title = viewChild<ElementRef<HTMLElement>>('title');
  private announced = false;

  protected readonly headline = computed(() => {
    const order = this.store.order();
    return order ? orderHeadline(order) : null;
  });
  /** the buyer still has to pay: how to do it comes before any secondary action */
  protected readonly mustPay = computed(() => ['AWAITING_PROOF', 'REJECTED'].includes(this.store.order()?.paymentStatus ?? ''));
  protected readonly timeline = computed(() => {
    const order = this.store.order();
    return order ? orderTimeline(order) : [];
  });
  protected readonly deadline = computed(() => {
    const expiresAt = this.store.order()?.expiresAt;
    return expiresAt ? { at: formatDeadline(expiresAt), left: timeLeft(expiresAt, this.now()) } : null;
  });
  protected readonly gathering = computed(() => {
    const order = this.store.order();
    return !!order && order.gatheredFromBranches && order.orderStatus === 'OPEN' && !['EXPIRED', 'CANCELLED'].includes(order.paymentStatus);
  });
  protected readonly amount = computed(() => {
    const order = this.store.order();
    return order ? { shown: money(order.total), plain: order.total.replace('.', ',') } : null;
  });
  protected readonly lines = computed<OrderSummaryLine[]>(
    () =>
      this.store.order()?.items.map((item) => ({
        name: item.name,
        detail: `${item.quantity} × ${money(item.unitPrice)} · ${item.code}`,
        total: money(item.lineTotal),
      })) ?? [],
  );
  protected readonly rows = computed<OrderSummaryRow[]>(() => {
    const order = this.store.order();
    if (!order) return [];
    const delivery = order.fulfillment.type === 'DELIVERY';
    return [
      { label: 'Subtotal', value: money(order.subtotal) },
      ...(Decimal.of(order.roundingAmount).isZero() ? [] : [{ label: 'Redondeo', value: money(order.roundingAmount) }]),
      ...(delivery ? [{ label: 'Envío', value: order.shippingCost === null ? 'A coordinar' : money(order.shippingCost) }] : []),
    ];
  });

  constructor() {
    // the button that led here is gone: the heading takes the focus, once
    effect(() => {
      const title = this.title();
      if (!title || this.announced) return;
      this.announced = true;
      title.nativeElement.focus({ preventScroll: true });
    });
    effect(() => {
      const code = this.code();
      untracked(() => void this.open(code));
    });
    effect(() => {
      // the QR is only needed while there is something to pay
      if (this.store.order()?.payment?.hasQr) untracked(() => this.loadQr());
    });

    const meta = inject(Meta);
    // nothing of this address goes to other sites, e.g. through the WhatsApp link
    const referrer = meta.addTag({ name: 'referrer', content: 'no-referrer' });
    const view = this.document.defaultView;
    const visible = () => this.document.visibilityState === 'visible';
    const onReturn = () => {
      this.now.set(Date.now());
      if (visible() && Date.now() - this.lastAsked >= FOCUS_GAP_MS) void this.refresh();
    };
    view?.addEventListener('focus', onReturn);
    this.document.addEventListener('visibilitychange', onReturn);
    const clock = setInterval(() => this.now.set(Date.now()), CLOCK_MS);
    const poll = setInterval(() => {
      if (visible() && this.store.waiting()) void this.refresh();
    }, POLL_MS);
    inject(DestroyRef).onDestroy(() => {
      view?.removeEventListener('focus', onReturn);
      this.document.removeEventListener('visibilitychange', onReturn);
      clearInterval(clock);
      clearInterval(poll);
      referrer?.remove();
      this.dropQr();
    });
  }

  protected refresh(): Promise<void> {
    this.lastAsked = Date.now();
    return this.store.refresh();
  }

  protected reload(): void {
    void this.open(this.code());
  }

  protected upload(files: File[]): void {
    const [file] = files;
    if (file) void this.store.send(file);
  }

  protected size(bytes: number): string {
    return bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1).replace('.', ',')} MB`;
  }

  protected pickup(order: StoreOrderView) {
    return order.fulfillment.type === 'PICKUP' ? order.fulfillment.pickup : null;
  }

  protected delivery(order: StoreOrderView) {
    return order.fulfillment.type === 'DELIVERY' ? order.fulfillment : null;
  }

  protected async copyLink(): Promise<void> {
    const link = orderLink(this.document.location.origin, this.code(), this.store.token());
    try {
      await this.document.defaultView?.navigator.clipboard.writeText(link);
      this.toasts.success('Enlace copiado. Quien lo tenga puede ver tu pedido.');
    } catch {
      this.toasts.warning('No pudimos copiar el enlace. Guarda esta página en tus marcadores.');
    }
  }

  private async open(code: string): Promise<void> {
    const linkToken = tokenFromFragment(this.route.snapshot.fragment);
    this.dropQr();
    this.lastAsked = Date.now();
    await this.store.open(code, linkToken);
    // once this device keeps the token, the address does not need to carry it
    if (linkToken && this.store.tokenSaved()) this.location.replaceState(`/pedido/${encodeURIComponent(code)}`);
  }

  private loadQr(): void {
    if (this.qrUrl() || this.qrLoading) return;
    this.qrLoading = true;
    this.qrFailed.set(false);
    this.api.paymentQr().pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (blob) => {
        this.qrLoading = false;
        this.dropQr();
        this.qrName.set(`qr-de-pago.${EXTENSIONS[blob.type] ?? 'png'}`);
        this.qrUrl.set(URL.createObjectURL(blob));
      },
      error: () => {
        this.qrLoading = false;
        this.qrFailed.set(true);
      },
    });
  }

  private dropQr(): void {
    if (this.qrUrl()) URL.revokeObjectURL(this.qrUrl());
    this.qrUrl.set('');
  }
}
