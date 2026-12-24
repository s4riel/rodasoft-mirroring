import { provideZonelessChangeDetection } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import type { StoreCheckoutQuote } from '@rodasoft/domain';
import { of, throwError } from 'rxjs';
import { CART_KEY } from '../../cart/cart-storage';
import { SiteContentApi } from '../../data-access/site-content.api';
import { StoreApiClient } from '../../data-access/store-api.client';
import { CartPage } from './cart.page';

const quote = (changes: Partial<StoreCheckoutQuote> = {}): StoreCheckoutQuote => ({
  lines: [{ productId: 'a', name: 'Rodamiento 6205', code: '6205', quantity: 2, unitPrice: '85.00', lineTotal: '170.00', available: true, reason: null, availableQuantity: null }],
  subtotal: '170.00',
  roundingAmount: '0.00',
  total: '170.00',
  pickupPoints: [],
  shippingZones: [],
  paymentMethods: [],
  expiryHours: 24,
  gatheredFromBranches: false,
  ...changes,
});

describe('CartPage', () => {
  const api = { quote: jest.fn(), photoUrl: (file: string) => `/photo/${file}` };
  const content = { branches: () => of([{ whatsapp: '59170000000' }]) };

  const fill = (quantity = 2) =>
    localStorage.setItem(CART_KEY, JSON.stringify({ v: 1, items: [{ productId: 'a', quantity, code: '6205', name: 'Rodamiento 6205', slug: '6205' }] }));

  async function render(): Promise<{ fixture: ComponentFixture<CartPage>; el: HTMLElement; text: () => string }> {
    TestBed.configureTestingModule({
      imports: [CartPage],
      providers: [provideZonelessChangeDetection(), provideRouter([]), { provide: StoreApiClient, useValue: api }, { provide: SiteContentApi, useValue: content }],
    });
    const fixture = TestBed.createComponent(CartPage);
    await settle(fixture);
    const el = fixture.nativeElement as HTMLElement;
    return { fixture, el, text: () => (el.textContent ?? '').replace(/\s+/g, ' ') };
  }

  /** the quote is debounced, so give it time to be asked and answered */
  async function settle(fixture: ComponentFixture<CartPage>) {
    await fixture.whenStable();
    await new Promise((resolve) => setTimeout(resolve, 400));
    await fixture.whenStable();
  }

  const button = (el: HTMLElement, label: string) =>
    Array.from(el.querySelectorAll('button')).find((b) => b.textContent?.includes(label) || b.getAttribute('aria-label') === label);

  beforeEach(() => {
    jest.clearAllMocks();
    localStorage.clear();
    api.quote.mockReturnValue(of(quote()));
  });

  it('offers the catalog and the guide when empty', async () => {
    const { el, text } = await render();
    expect(text()).toContain('Tu carrito está vacío');
    expect(el.querySelector('a[href="/productos"]')).toBeTruthy();
    expect(el.querySelector('rs-bearing-guide')).toBeTruthy();
    expect(api.quote).not.toHaveBeenCalled();
  });

  it('shows the lines and totals of the server and finishes by WhatsApp with the cart written', async () => {
    fill();
    const { el, text } = await render();
    expect(text()).toContain('Bs 170,00');
    const href = decodeURIComponent(el.querySelector('a.finish')?.getAttribute('href') ?? '');
    expect(href).toContain('wa.me/59170000000');
    expect(href).toContain('2 × 6205 — Rodamiento 6205');
    expect(text()).not.toContain('Juntamos tu pedido');
  });

  it('says calmly that the order is gathered between branches', async () => {
    fill();
    api.quote.mockReturnValue(of(quote({ gatheredFromBranches: true })));
    const { text } = await render();
    expect(text()).toContain('Juntamos tu pedido entre nuestras sucursales');
  });

  it('offers to lower the quantity and only then changes it', async () => {
    fill(5);
    api.quote.mockReturnValue(
      of(quote({ lines: [{ ...quote().lines[0]!, quantity: 5, available: false, reason: 'INSUFFICIENT_STOCK', availableQuantity: 3, lineTotal: null }] })),
    );
    const { fixture, el, text } = await render();
    expect(text()).toContain('Pediste 5 y hay 3 disponibles');
    expect(el.querySelector('a.finish')).toBeNull();

    button(el, 'Cambiar a 3')?.click();
    await settle(fixture);
    expect(api.quote).toHaveBeenLastCalledWith([{ productId: 'a', quantity: 3 }]);
    expect(text()).not.toContain('Pediste');
  });

  it('removes a line and brings it back', async () => {
    fill();
    const { fixture, el, text } = await render();
    button(el, 'Quitar 6205 del carrito')?.click();
    await settle(fixture);
    expect(text()).toContain('Quitaste 6205.');
    expect(text()).toContain('Tu carrito está vacío');

    button(el, 'Deshacer')?.click();
    await settle(fixture);
    expect(el.querySelectorAll('rs-cart-line').length).toBeGreaterThan(0);
  });

  it('says which products the amounts leave out', async () => {
    fill(5);
    api.quote.mockReturnValue(
      of(quote({ lines: [{ ...quote().lines[0]!, quantity: 5, available: false, reason: 'INSUFFICIENT_STOCK', availableQuantity: 3, lineTotal: null }] })),
    );
    const { text } = await render();
    expect(text()).toContain('Total de lo disponible');
    expect(text()).toContain('No incluye: 6205.');
  });

  it('moves the focus to "Deshacer" after removing, and to the line after undoing', async () => {
    fill();
    const { fixture, el, text } = await render();
    expect(text()).not.toContain('de lo disponible');
    button(el, 'Quitar 6205 del carrito')?.click();
    await settle(fixture);
    // the only line left: the cart is empty and the focus still has somewhere to be
    expect(document.activeElement).toBe(button(el, 'Deshacer'));

    button(el, 'Deshacer')?.click();
    await settle(fixture);
    expect(document.activeElement?.getAttribute('data-line')).toBe('a');
  });

  it('keeps the focus on the line after lowering its quantity', async () => {
    fill(5);
    api.quote.mockReturnValue(
      of(quote({ lines: [{ ...quote().lines[0]!, quantity: 5, available: false, reason: 'INSUFFICIENT_STOCK', availableQuantity: 3, lineTotal: null }] })),
    );
    const { fixture, el } = await render();
    button(el, 'Cambiar a 3')?.click();
    await settle(fixture);
    expect(document.activeElement?.getAttribute('data-line')).toBe('a');
  });

  it('keeps the cart when the server cannot be reached and lets the buyer retry', async () => {
    fill();
    api.quote.mockReturnValueOnce(throwError(() => new Error('offline')));
    const { fixture, el, text } = await render();
    expect(text()).toContain('No pudimos consultar precios y stock');
    expect(el.querySelectorAll('rs-cart-line').length).toBe(1);

    button(el, 'Reintentar')?.click();
    await settle(fixture);
    expect(text()).toContain('Bs 170,00');
  });
});
