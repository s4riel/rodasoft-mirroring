import { HttpErrorResponse } from '@angular/common/http';
import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, provideRouter } from '@angular/router';
import type { StoreOrderView } from '@rodasoft/domain';
import { of, throwError } from 'rxjs';
import { orderView } from '../../checkout/checkout.testing';
import { OrderApi } from '../../data-access/order.api';
import { SiteContentApi } from '../../data-access/site-content.api';
import { StoreApiClient } from '../../data-access/store-api.client';
import { OrderPage } from './order.page';

describe('OrderPage', () => {
  const api = { view: jest.fn(), uploadProof: jest.fn(), paymentQr: jest.fn() };
  const content = { branches: () => of([{ whatsapp: '59170000000' }]) };

  async function render(order: StoreOrderView | null, fragment: string | null = 't=secret-token') {
    api.view.mockReturnValue(order ? of(order) : throwError(() => new HttpErrorResponse({ status: 404 })));
    TestBed.configureTestingModule({
      imports: [OrderPage],
      providers: [
        provideZonelessChangeDetection(),
        provideRouter([]),
        { provide: ActivatedRoute, useValue: { snapshot: { fragment } } },
        { provide: OrderApi, useValue: api },
        { provide: StoreApiClient, useValue: {} },
        { provide: SiteContentApi, useValue: content },
      ],
    });
    const fixture = TestBed.createComponent(OrderPage);
    fixture.componentRef.setInput('code', 'PED-000001');
    await fixture.whenStable();
    await new Promise((resolve) => setTimeout(resolve));
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;
    return { fixture, el, text: () => (el.textContent ?? '').replace(/\s+/g, ' ') };
  }

  const hrefs = (el: HTMLElement) => Array.from(el.querySelectorAll('a')).map((a) => decodeURIComponent(a.getAttribute('href') ?? ''));

  beforeEach(() => {
    jest.clearAllMocks();
    localStorage.clear();
  });

  it('says what to pay, how and until when, without the token in any link', async () => {
    const { el, text } = await render(orderView());
    expect(text()).toContain('Pedido PED-000001');
    expect(text()).toContain('Bs 170,00');
    expect(text()).toContain('000-TEST');
    expect(text()).toContain('hora de Bolivia');
    expect(text()).toContain('A coordinar');
    expect(el.querySelector('rs-file-dropzone')).toBeTruthy();
    expect(hrefs(el).some((href) => href.includes('wa.me') && href.includes('PED-000001'))).toBe(true);
    expect(hrefs(el).join(' ')).not.toContain('secret-token');
    expect(document.head.querySelector('meta[name="referrer"]')?.getAttribute('content')).toBe('no-referrer');
  });

  it('puts how to pay before the secondary actions, and those by the status when nothing is left to pay', async () => {
    const paying = await render(orderView());
    const pay = paying.el.querySelector('.pay') as Element;
    const refresh = paying.el.querySelector('.refresh') as Element;
    expect(pay.compareDocumentPosition(refresh) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    TestBed.resetTestingModule();

    const { el } = await render(orderView({ paymentStatus: 'IN_REVIEW' }));
    expect(el.querySelector('.state .refresh')).toBeTruthy();
    expect(el.querySelectorAll('.refresh')).toHaveLength(1);
  });

  it('shows the reason of a rejection and lets a new receipt be uploaded', async () => {
    const { el, text } = await render(orderView({ paymentStatus: 'REJECTED', rejectionReason: 'La foto no se lee' }));
    expect(text()).toContain('No pudimos confirmar tu pago');
    expect(text()).toContain('La foto no se lee');
    expect(el.querySelector('rs-file-dropzone')).toBeTruthy();
  });

  it('offers to buy again once expired, with nothing left to pay', async () => {
    const { el, text } = await render(orderView({ paymentStatus: 'EXPIRED', orderStatus: 'CANCELLED', payment: null, canUploadProof: false, expiresAt: null }));
    expect(text()).toContain('Tu pedido venció');
    expect(text()).toContain('Comprar de nuevo');
    expect(el.querySelector('rs-file-dropzone')).toBeNull();
    expect(el.querySelector('rs-copy-field')).toBeNull();
  });

  it('gives one state that reveals nothing for a wrong token', async () => {
    const { el, text } = await render(null);
    expect(text()).toContain('No pudimos abrir este pedido');
    expect(text()).not.toContain('PED-000001');
    expect(hrefs(el).some((href) => href.includes('wa.me'))).toBe(true);
  });
});
