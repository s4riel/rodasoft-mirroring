import { DOCUMENT } from '@angular/common';
import { computed, effect, inject, Injectable, signal, untracked } from '@angular/core';
import { Router } from '@angular/router';
import { Decimal, IdentityDocumentType, type CreateStoreOrderInput } from '@rodasoft/domain';
import { firstValueFrom } from 'rxjs';
import { CartStore } from '../cart/cart.store';
import { OrderApi } from '../data-access/order.api';
import { orderLink, saveOrderToken } from '../order/order-tokens';
import { readJson, removeItem, safeStorage, writeJson } from './browser-storage';
import { ATTEMPT_KEY, fingerprint, newIdempotencyKey, parseAttempt, parsePending, PENDING_KEY, REPLAY_MS, type CheckoutAttempt } from './checkout-attempt';
import { DRAFT_KEY, emptyDraft, parseDraft, type CheckoutDraft, type CheckoutStep } from './checkout-draft';
import { checkoutProblem, outcomeUnknown, problemCode, settlesRepeat, UNKNOWN_OUTCOME, type CheckoutProblem } from './checkout-errors';
import { selectionOf, stepErrors, type CheckoutErrors, type CheckoutField } from './checkout-validation';

/** `sending`: a request is on its way. `unknown`: it got no definitive answer. `placed`: the order exists. */
export type CheckoutPhase = 'editing' | 'sending' | 'unknown' | 'placed';

const STEPS: readonly CheckoutStep[] = [1, 2, 3];

/**
 * The checkout (HU-WEB-10, 11): what the buyer typed, what the store offers and the one order a purchase may create. No DOM.
 * Money always comes from the quote; the only sum made here is goods plus the zone's shipping, which is what the server compares.
 */
@Injectable({ providedIn: 'root' })
export class CheckoutStore {
  private readonly cart = inject(CartStore);
  private readonly api = inject(OrderApi);
  private readonly router = inject(Router);
  private readonly window = inject(DOCUMENT).defaultView;

  readonly draft = signal<CheckoutDraft>(emptyDraft());
  readonly phase = signal<CheckoutPhase>('editing');
  readonly problem = signal<CheckoutProblem | null>(null);
  /** the order exists but its page did not open: a link that loads it from scratch */
  readonly stranded = signal<{ code: string; href: string } | null>(null);
  /** steps whose errors are on screen: the buyer asked to go past them */
  private readonly checked = signal<ReadonlySet<CheckoutStep>>(new Set());
  private readonly serverErrors = signal<CheckoutErrors>({});
  /** the attempt in memory when the browser keeps nothing */
  private attempt: CheckoutAttempt | null = null;

  readonly quote = this.cart.quote;
  readonly selection = computed(() => selectionOf(this.draft(), this.quote()));
  readonly step = computed(() => this.draft().step);
  readonly errors = computed<CheckoutErrors>(() => ({
    ...(this.checked().has(this.step()) ? stepErrors(this.step(), this.draft(), this.selection()) : {}),
    ...this.serverErrors(),
  }));

  readonly pickupPoint = computed(() => this.quote()?.pickupPoints.find((p) => p.branchId === this.selection().branchId) ?? null);
  readonly zone = computed(() => this.quote()?.shippingZones.find((z) => z.zoneId === this.selection().zoneId) ?? null);

  /** null for a pickup or before a zone is chosen; `cost` null is not charged with the order. */
  readonly shipping = computed(() => {
    if (this.selection().fulfillment !== 'DELIVERY') return null;
    const zone = this.zone();
    return zone ? { name: zone.name, cost: zone.cost } : null;
  });

  /** Goods plus shipping, as the server adds them; null until it priced the cart. */
  readonly payable = computed(() => {
    const quote = this.quote();
    return quote ? Decimal.of(quote.total).add(Decimal.of(this.shipping()?.cost ?? '0')).toString() : null;
  });

  readonly canConfirm = computed(() => this.phase() === 'editing' && this.cart.canFinish() && !!this.quote()?.paymentMethods.length);

  constructor() {
    this.restore();
    effect(() => {
      const draft = this.draft();
      if (this.phase() !== 'placed') untracked(() => writeJson(this.storage(), DRAFT_KEY, draft));
    });
  }

  /** The page calls this when it opens: a purchase left without an answer is settled first. */
  async enter(): Promise<void> {
    this.cart.hydrate();
    if (this.phase() === 'sending') return;
    this.problem.set(null);
    this.serverErrors.set({});
    this.checked.set(new Set());
    this.stranded.set(null);
    this.restore();
    this.phase.set('editing');
    const attempt = this.pendingAttempt();
    if (!attempt) return;
    // an old attempt, or one for a cart that has changed since, is only sent when the buyer asks
    if (Date.now() - attempt.at < REPLAY_MS && this.stillInCart(attempt)) await this.send(attempt, true);
    else {
      this.phase.set('unknown');
      this.problem.set(UNKNOWN_OUTCOME);
    }
  }

  patch(changes: Partial<CheckoutDraft>): void {
    this.draft.update((draft) => {
      const next = { ...draft, ...changes };
      if (next.documentType !== IdentityDocumentType.CI) next.complement = '';
      return next;
    });
    this.serverErrors.update((errors) => {
      const left = { ...errors };
      for (const key of Object.keys(changes)) delete left[key as CheckoutField];
      if (changes.documentType !== undefined) delete left.documentNumber;
      return left;
    });
  }

  /** @returns false when a step before `target` has something to fix; that step is then the current one */
  goTo(target: CheckoutStep): boolean {
    const blocked = this.firstInvalid(STEPS.filter((step) => step < target));
    if (blocked) return false;
    this.draft.update((draft) => ({ ...draft, step: target }));
    // the last screen before paying shows fresh prices and stock
    if (target === 3) this.cart.retry();
    return true;
  }

  async confirm(): Promise<void> {
    // one purchase at a time: a second click finds the first one on its way
    if (this.phase() !== 'editing' || this.firstInvalid(STEPS) || !this.canConfirm()) return;
    const body = this.body();
    const print = fingerprint(body);
    // the same purchase left unanswered here or in another tab keeps its key, so it cannot become a second order
    const pending = parsePending(readJson(this.local(), PENDING_KEY), Date.now());
    const reused = pending?.print === print ? pending : null;
    const attempt: CheckoutAttempt = { key: reused?.key ?? newIdempotencyKey((this.window as Window).crypto), body, at: reused?.at ?? Date.now() };
    this.attempt = attempt;
    writeJson(this.storage(), ATTEMPT_KEY, attempt);
    writeJson(this.local(), PENDING_KEY, { key: attempt.key, print, at: attempt.at });
    await this.send(attempt, !!reused);
  }

  /** Sends the same body with the same key again: it returns the order, or creates the one that never arrived. */
  async confirmPending(): Promise<void> {
    const attempt = this.pendingAttempt();
    if (!attempt || this.phase() === 'sending') return;
    await this.send(attempt, true);
  }

  private pendingAttempt(): CheckoutAttempt | null {
    return parseAttempt(readJson(this.storage(), ATTEMPT_KEY)) ?? this.attempt;
  }

  private stillInCart(attempt: CheckoutAttempt): boolean {
    const cart = new Map(this.cart.items().map((item) => [item.productId, item.quantity]));
    return attempt.body.items.every((item) => (cart.get(item.productId) ?? 0) >= item.quantity);
  }

  private local(): Storage | null {
    return safeStorage(this.window, 'localStorage');
  }

  private firstInvalid(steps: readonly CheckoutStep[]): CheckoutStep | null {
    const step = steps.find((s) => Object.keys(stepErrors(s, this.draft(), this.selection())).length > 0);
    if (!step) return null;
    this.checked.update((all) => new Set([...all, step]));
    this.draft.update((draft) => ({ ...draft, step }));
    return step;
  }

  private storage(): Storage | null {
    return safeStorage(this.window, 'sessionStorage');
  }

  private restore(): void {
    const stored = readJson(this.storage(), DRAFT_KEY);
    if (stored) this.draft.set(parseDraft(stored));
  }

  private dropAttempt(key: string): void {
    this.attempt = null;
    if (parsePending(readJson(this.local(), PENDING_KEY), Date.now())?.key === key) removeItem(this.local(), PENDING_KEY);
    removeItem(this.storage(), ATTEMPT_KEY);
  }

  private async send(attempt: CheckoutAttempt, again: boolean): Promise<void> {
    this.phase.set('sending');
    this.problem.set(null);
    this.serverErrors.set({});
    let created;
    try {
      created = await firstValueFrom(this.api.create(attempt.body, attempt.key));
    } catch (error) {
      this.refused(error, attempt, again);
      return;
    }
    const { token, order } = created;
    this.phase.set('placed');
    this.dropAttempt(attempt.key);
    removeItem(this.storage(), DRAFT_KEY);
    this.draft.set(emptyDraft());
    const saved = saveOrderToken(safeStorage(this.window, 'localStorage'), order.code, token);
    this.cart.setPickupBranch(null);
    this.cart.removeOrdered(attempt.body.items);
    // without storage the token stays in the fragment, which is never sent to a server
    const opened = await this.router.navigate(['/pedido', order.code], { replaceUrl: true, fragment: saved ? undefined : `t=${token}` }).catch(() => false);
    // the order page is loaded on demand: a dropped connection or a new deploy can keep it from opening
    if (!opened) {
      const path = `/pedido/${encodeURIComponent(order.code)}`;
      this.stranded.set({ code: order.code, href: saved ? path : orderLink('', order.code, token) });
    }
  }

  private refused(error: unknown, attempt: CheckoutAttempt, again: boolean): void {
    if (outcomeUnknown(error) || (again && !settlesRepeat(error))) {
      this.phase.set('unknown');
      this.problem.set(UNKNOWN_OUTCOME);
      return;
    }
    this.dropAttempt(attempt.key);
    this.phase.set('editing');
    const problem = checkoutProblem(error, {
      productName: (id) => {
        const line = this.cart.lines().find((l) => l.productId === id);
        return line ? `${line.code} (${line.name})` : 'un producto';
      },
      documentType: attempt.body.billing.documentType,
      expectedTotal: attempt.body.expectedTotal ?? null,
    });
    this.problem.set(problem);
    const step = problem.step;
    if (step) this.draft.update((draft) => ({ ...draft, step }));
    const code = problemCode(error);
    if (code === 'PICKUP_POINT_UNAVAILABLE') {
      this.patch({ branchId: null });
      this.cart.setPickupBranch(null);
    }
    if (code === 'SHIPPING_ZONE_UNAVAILABLE') this.patch({ zoneId: null });
    this.serverErrors.set(problem.fieldErrors ?? {});
    // what the store offers or charges may have changed: ask again, and the buyer confirms what they see then
    this.cart.retry();
  }

  private body(): CreateStoreOrderInput {
    const draft = this.draft();
    const { fulfillment, branchId, zoneId, paymentMethod } = this.selection();
    const email = draft.email.trim();
    const complement = draft.documentType === IdentityDocumentType.CI ? draft.complement.trim() : '';
    const reference = draft.reference.trim();
    const notes = draft.notes.trim();
    return {
      items: this.cart.items().map(({ productId, quantity }) => ({ productId, quantity })),
      fulfillment:
        fulfillment === 'PICKUP'
          ? { type: 'PICKUP', branchId: branchId as string }
          : { type: 'DELIVERY', zoneId: zoneId as string, address: draft.address.trim(), ...(reference ? { reference } : {}) },
      contact: { name: draft.name.trim(), phone: draft.phone.trim(), ...(email ? { email } : {}) },
      billing: {
        documentType: draft.documentType,
        documentNumber: draft.documentNumber.trim(),
        ...(complement ? { complement } : {}),
        name: draft.businessName.trim(),
      },
      paymentMethod: paymentMethod as NonNullable<typeof paymentMethod>,
      ...(notes ? { notes } : {}),
      expectedTotal: this.payable() as string,
    };
  }
}
