import { provideZonelessChangeDetection } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { of } from 'rxjs';
import { checkoutQuote, filledDraft, orderView, storeCart, storeDraft } from '../../checkout/checkout.testing';
import { OrderApi } from '../../data-access/order.api';
import { SiteContentApi } from '../../data-access/site-content.api';
import { StoreApiClient } from '../../data-access/store-api.client';
import { CheckoutPage } from './checkout.page';

describe('CheckoutPage', () => {
  const api = { quote: jest.fn(), photoUrl: (file: string) => file };
  const orders = { create: jest.fn() };
  const content = { branches: () => of([{ whatsapp: '59170000000' }]) };

  async function render(): Promise<{ fixture: ComponentFixture<CheckoutPage>; el: HTMLElement; text: () => string }> {
    TestBed.configureTestingModule({
      imports: [CheckoutPage],
      providers: [
        provideZonelessChangeDetection(),
        provideRouter([]),
        { provide: StoreApiClient, useValue: api },
        { provide: OrderApi, useValue: orders },
        { provide: SiteContentApi, useValue: content },
      ],
    });
    jest.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    const fixture = TestBed.createComponent(CheckoutPage);
    await settle(fixture);
    const el = fixture.nativeElement as HTMLElement;
    return { fixture, el, text: () => (el.textContent ?? '').replace(/\s+/g, ' ') };
  }

  /** the quote is debounced, so give it time to be asked and answered */
  async function settle(fixture: ComponentFixture<CheckoutPage>) {
    await fixture.whenStable();
    await new Promise((resolve) => setTimeout(resolve, 400));
    await fixture.whenStable();
  }

  const button = (el: HTMLElement, label: string) => Array.from(el.querySelectorAll('button')).find((b) => b.textContent?.includes(label));

  beforeEach(() => {
    jest.clearAllMocks();
    localStorage.clear();
    sessionStorage.clear();
    api.quote.mockReturnValue(of(checkoutQuote()));
    orders.create.mockReturnValue(of({ token: 't', order: orderView() }));
  });

  it('shows the workshop empty state with an empty cart', async () => {
    const { el, text } = await render();
    expect(text()).toContain('Tu carrito está vacío');
    expect(el.querySelector('rs-store-state')).toBeTruthy();
    expect(el.querySelector('form')).toBeNull();
  });

  it('offers WhatsApp when the company has not set up payments', async () => {
    storeCart();
    api.quote.mockReturnValue(of(checkoutQuote({ paymentMethods: [] })));
    const { el, text } = await render();
    expect(text()).toContain('Todavía no recibimos pagos en línea');
    expect(el.querySelector('a[href*="wa.me"]')).toBeTruthy();
  });

  it('marks the first wrong field and focuses it', async () => {
    storeCart();
    const { fixture, el, text } = await render();
    button(el, 'Continuar')?.click();
    await settle(fixture);
    expect(text()).toContain('Escribe tu nombre.');
    expect(document.activeElement?.id).toBe('co-name');
    expect(el.querySelector('#co-name')?.getAttribute('aria-invalid')).toBe('true');
    expect(el.querySelector('#co-name')?.getAttribute('autocomplete')).toBe('name');
  });

  it('asks the quote for the pickup branch and moves the focus to the next heading', async () => {
    storeCart();
    storeDraft(filledDraft({ step: 1 }));
    api.quote.mockReturnValue(of(checkoutQuote({ gatheredFromBranches: true })));
    const { fixture, el, text } = await render();
    button(el, 'Continuar')?.click();
    await settle(fixture);
    expect(document.activeElement?.textContent).toContain('Entrega');
    expect(api.quote).toHaveBeenLastCalledWith([{ productId: 'a', quantity: 2 }], 'b1');
    expect(text()).toContain('Juntamos tu pedido');
  });

  it('never shows a zone without cost as free', async () => {
    storeCart();
    storeDraft(filledDraft({ step: 2, fulfillment: 'DELIVERY', zoneId: 'z2' }));
    const { text } = await render();
    expect(text()).toContain('Zona a coordinar · A coordinar');
    expect(text()).toContain('El envío se coordina aparte');
    expect(text()).not.toMatch(/gratis/i);
  });

  it('confirms with the total on the button, once', async () => {
    storeCart();
    storeDraft(filledDraft());
    const { fixture, el, text } = await render();
    // the branch picked by itself is quoted too, and the button waits for that answer
    await settle(fixture);
    const confirm = button(el, 'Confirmar pedido por Bs 170,00');
    expect(confirm?.disabled).toBe(false);
    confirm?.click();
    confirm?.click();
    await settle(fixture);
    expect(orders.create).toHaveBeenCalledTimes(1);
    expect(text()).toContain('Abriendo tu pedido');
  });
});
