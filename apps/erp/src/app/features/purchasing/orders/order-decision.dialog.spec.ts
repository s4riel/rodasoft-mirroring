import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Component, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import type { PurchaseOrderDetail } from '@rodasoft/domain';
import { OrderDecisionDialog, type OrderDecisionResult } from './order-decision.dialog';
import { purchaseOrder } from './orders.testing';

@Component({
  imports: [OrderDecisionDialog],
  template: `<rs-order-decision-dialog [(open)]="open" [order]="order()" (decided)="result.set($event)" />`,
})
class HostComponent {
  readonly open = signal(true);
  readonly order = signal<PurchaseOrderDetail>(purchaseOrder());
  readonly result = signal<OrderDecisionResult | null>(null);
}

/** CO-07 · Management decides an order (HU-COM-11). */
describe('OrderDecisionDialog', () => {
  let http: HttpTestingController;

  async function setup() {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    http = TestBed.inject(HttpTestingController);
    const fixture = TestBed.createComponent(HostComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    return { fixture, el: fixture.nativeElement as HTMLElement, host: fixture.componentInstance };
  }
  async function settle(fixture: ComponentFixture<HostComponent>) {
    await fixture.whenStable();
    fixture.detectChanges();
  }
  const byId = (el: HTMLElement, id: string) => el.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
  const text = (el: HTMLElement) => el.textContent?.replace(/\s+/g, ' ') ?? '';
  async function pick(fixture: ComponentFixture<HostComponent>, label: string) {
    const card = Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('rs-radio-card')).find((node) => node.textContent?.includes(label));
    (card as HTMLElement).click();
    await settle(fixture);
  }
  async function write(fixture: ComponentFixture<HostComponent>, value: string) {
    const box = byId(fixture.nativeElement, 'decision-comment') as HTMLTextAreaElement;
    box.value = value;
    box.dispatchEvent(new Event('input', { bubbles: true }));
    await settle(fixture);
  }
  async function confirm(fixture: ComponentFixture<HostComponent>) {
    (byId(fixture.nativeElement, 'decision-confirm') as HTMLButtonElement).click();
    await settle(fixture);
  }

  afterEach(() => http.verify());

  it('shows the supplier, the total and the number of products', async () => {
    const { el } = await setup();
    expect(byId(el, 'decision-title')?.textContent).toContain('OC-0034 · Distribuidora Andina');
    const summary = byId(el, 'decision-summary')?.textContent ?? '';
    expect(summary).toContain('USD 3.100,00');
    expect(summary).toContain('2 productos');
    expect(summary).toContain('13 piezas');
    expect(text(el)).toContain('Aprobar');
    expect(text(el)).toContain('Observar');
    expect(text(el)).toContain('Rechazar');
  });

  it('approves without a comment', async () => {
    const { fixture, host } = await setup();
    await confirm(fixture);
    const request = http.expectOne('/api/v1/purchasing/orders/o1/decide');
    expect(request.request.body).toEqual({ decision: 'APPROVE', comment: null, expectedUpdatedAt: '2026-11-14T15:00:00.000Z' });
    request.flush(purchaseOrder({ status: 'APPROVED', canDecide: false }));
    await settle(fixture);
    expect(host.result()?.decision).toBe('APPROVE');
    expect(host.result()?.order.status).toBe('APPROVED');
    expect(host.open()).toBe(false);
  });

  it.each(['Observar', 'Rechazar'])('asks for a comment before it %s the order', async (label) => {
    const { fixture, el, host } = await setup();
    await pick(fixture, label);
    await confirm(fixture);
    http.expectNone('/api/v1/purchasing/orders/o1/decide');
    expect(text(el)).toContain('Escribe el motivo');

    await write(fixture, 'Falta el flete');
    await confirm(fixture);
    const request = http.expectOne('/api/v1/purchasing/orders/o1/decide');
    expect(request.request.body).toMatchObject({ decision: label === 'Observar' ? 'QUERY' : 'REJECT', comment: 'Falta el flete' });
    request.flush(purchaseOrder({ status: label === 'Observar' ? 'DRAFT' : 'REJECTED' }));
    await settle(fixture);
    expect(host.result()?.decision).toBe(label === 'Observar' ? 'QUERY' : 'REJECT');
  });

  it('says why when the server refuses and keeps the dialog open', async () => {
    const { fixture, el, host } = await setup();
    await confirm(fixture);
    http.expectOne('/api/v1/purchasing/orders/o1/decide').flush({ code: 'PURCHASE_ORDER_MODIFIED', message: 'x' }, { status: 409, statusText: 'Conflict' });
    await settle(fixture);
    expect(byId(el, 'decision-error')).not.toBeNull();
    expect(host.open()).toBe(true);
    expect(host.result()).toBeNull();
  });
});
