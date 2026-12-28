import { afterNextRender, ChangeDetectionStrategy, Component, computed, DestroyRef, effect, ElementRef, inject, Injector, linkedSignal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Decimal, IdentityDocumentType, WEB_NOTES_MAX, type WebPaymentMethod } from '@rodasoft/domain';
import {
  ButtonComponent,
  FieldComponent,
  GlassPanelComponent,
  IconComponent,
  InputDirective,
  OrderSummaryComponent,
  RadioCardComponent,
  RadioCardGroupComponent,
  SelectComponent,
  StepperComponent,
  StoreStateComponent,
  TextareaDirective,
  WorkshopSceneComponent,
  type OrderSummaryLine,
  type OrderSummaryRow,
  type SelectOption,
  type StepperStep,
} from '@rodasoft/ui';
import { CartStore } from '../../cart/cart.store';
import { injectWhatsappOrderLink } from '../../cart/checkout-link';
import type { CheckoutDraft, CheckoutStep } from '../../checkout/checkout-draft';
import { CheckoutStore } from '../../checkout/checkout.store';

const money = (amount: string): string => Decimal.of(amount).format();

const METHODS: Record<WebPaymentMethod, { label: string; description: string }> = {
  QR: { label: 'Pago con QR', description: 'Escaneas el QR con la app de tu banco.' },
  TRANSFER: { label: 'Transferencia bancaria', description: 'Transfieres a nuestra cuenta desde tu banco.' },
};

/** HU-WEB-10, 11 · Checkout (`/checkout`): three steps and the order summary. Client-rendered and not indexed. */
@Component({
  selector: 'rs-checkout-page',
  imports: [
    RouterLink,
    ButtonComponent,
    FieldComponent,
    GlassPanelComponent,
    IconComponent,
    InputDirective,
    OrderSummaryComponent,
    RadioCardComponent,
    RadioCardGroupComponent,
    SelectComponent,
    StepperComponent,
    StoreStateComponent,
    TextareaDirective,
    WorkshopSceneComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './checkout.page.html',
  styleUrl: './checkout.page.scss',
})
export class CheckoutPage {
  protected readonly store = inject(CheckoutStore);
  protected readonly cart = inject(CartStore);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);
  protected readonly whatsapp = injectWhatsappOrderLink();

  protected readonly notesMax = WEB_NOTES_MAX;
  protected readonly methods = METHODS;
  protected readonly ci = IdentityDocumentType.CI;
  protected readonly nit = IdentityDocumentType.NIT;
  protected readonly documentTypes: readonly SelectOption[] = [
    { value: IdentityDocumentType.CI, label: 'CI (carnet de identidad)' },
    { value: IdentityDocumentType.NIT, label: 'NIT' },
    { value: IdentityDocumentType.CEX, label: 'Carnet de extranjería' },
    { value: IdentityDocumentType.PAS, label: 'Pasaporte' },
    { value: IdentityDocumentType.OD, label: 'Otro documento' },
  ];
  protected readonly steps: readonly StepperStep[] = [{ label: 'Tus datos' }, { label: 'Entrega' }, { label: 'Pago' }];

  protected readonly summaryLines = computed<OrderSummaryLine[]>(() =>
    this.cart.lines().map((line) => ({
      name: line.name,
      detail: `${line.quantity} × ${line.unitPrice ? money(line.unitPrice) : '—'} · ${line.code}`,
      total: line.lineTotal ? money(line.lineTotal) : '—',
    })),
  );

  protected readonly summaryRows = computed<OrderSummaryRow[]>(() => {
    const quote = this.store.quote();
    if (!quote) return [];
    const shipping = this.store.shipping();
    return [
      { label: 'Subtotal', value: money(quote.subtotal) },
      ...(Decimal.of(quote.roundingAmount).isZero() ? [] : [{ label: 'Redondeo', value: money(quote.roundingAmount) }]),
      ...(shipping ? [{ label: `Envío · ${shipping.name}`, value: shipping.cost === null ? 'A coordinar' : money(shipping.cost) }] : []),
    ];
  });

  protected readonly total = computed(() => {
    const payable = this.store.payable();
    return payable ? money(payable) : '—';
  });

  /** Pickup branch or delivery zone, shown again where the order is confirmed. */
  protected readonly destination = computed(() => {
    if (this.store.selection().fulfillment === 'PICKUP') {
      const point = this.store.pickupPoint();
      return point ? `Recoges tu pedido en ${point.name}.` : null;
    }
    const zone = this.store.zone();
    return zone ? `Te lo enviamos a: ${zone.name}.` : null;
  });

  /** The goods total seen before the latest one, once it has moved while this page is open. */
  protected readonly totalBefore = linkedSignal<string | undefined, string | null>({
    source: () => this.store.quote()?.total,
    computation: (total, previous) => (previous?.source && total && previous.source !== total ? previous.source : (previous?.value ?? null)),
  });

  constructor() {
    this.cart.setMini(false);
    // read on every new total, so no change goes unnoticed
    effect(() => void this.totalBefore());
    inject(DestroyRef).onDestroy(this.cart.watch());
    inject(DestroyRef).onDestroy(() => this.cart.setPickupBranch(null));
    // the quote says whether the goods must be gathered for the branch the buyer picked
    effect(() => {
      const { fulfillment, branchId } = this.store.selection();
      const known = this.store.quote() !== null;
      untracked(() => {
        if (known) this.cart.setPickupBranch(fulfillment === 'PICKUP' ? branchId : null);
      });
    });
    void this.store.enter();
  }

  protected price(cost: string | null): string {
    return cost === null ? 'A coordinar' : money(cost);
  }

  protected patch(changes: Partial<CheckoutDraft>): void {
    this.store.patch(changes);
  }

  protected value(event: Event): string {
    return (event.target as HTMLInputElement | HTMLTextAreaElement).value;
  }

  /** Enter in a field does what the step's main button does. */
  protected submit(event: Event): void {
    event.preventDefault();
    if (this.store.step() < 3) this.next();
    else void this.confirm();
  }

  protected next(): void {
    this.show((this.store.step() + 1) as CheckoutStep);
  }

  /** Moving between steps moves the focus to the new heading, or to the field that keeps the buyer where they are. */
  protected show(step: CheckoutStep): void {
    const moved = this.store.goTo(step);
    this.focus(moved ? 'h2.step-title' : this.invalid);
  }

  private async confirm(): Promise<void> {
    const before = this.store.step();
    await this.store.confirm();
    if (this.store.phase() === 'placed') return;
    if (Object.keys(this.store.errors()).length) this.focus(this.invalid);
    else if (this.store.problem()) this.focus('.problem');
    else if (this.store.step() !== before) this.focus('h2.step-title');
  }

  protected async checkPending(): Promise<void> {
    await this.store.confirmPending();
    if (this.store.problem()) this.focus('.problem');
  }

  private readonly invalid = '[aria-invalid="true"], .choices.has-error [role="radio"]';

  private focus(selector: string): void {
    afterNextRender(() => this.host.nativeElement.querySelector<HTMLElement>(selector)?.focus(), { injector: this.injector });
  }
}
