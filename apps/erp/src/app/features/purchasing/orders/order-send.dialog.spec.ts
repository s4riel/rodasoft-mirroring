import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Component, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import type { PurchaseOrderDetail } from '@rodasoft/domain';
import { OrderSendDialog, type OrderSendResult } from './order-send.dialog';
import { purchaseOrder } from './orders.testing';

@Component({
  imports: [OrderSendDialog],
  template: `<rs-order-send-dialog [(open)]="open" [order]="order()" (sent)="result.set($event)" />`,
})
class HostComponent {
  readonly open = signal(true);
  readonly order = signal<PurchaseOrderDetail>(purchaseOrder({ status: 'APPROVED', canDecide: false, canSend: true }));
  readonly result = signal<OrderSendResult | null>(null);
}

/** CO-08 · Send the order to the supplier (HU-COM-12). */
describe('OrderSendDialog', () => {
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
  async function pick(fixture: ComponentFixture<HostComponent>, label: string) {
    const radio = Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('rs-radio')).find((node) => node.textContent?.trim() === label);
    (radio?.querySelector('input') as HTMLInputElement).click();
    await settle(fixture);
  }
  async function writeEmail(fixture: ComponentFixture<HostComponent>, value: string) {
    const box = byId(fixture.nativeElement, 'send-email') as HTMLInputElement;
    box.value = value;
    box.dispatchEvent(new Event('input', { bubbles: true }));
    await settle(fixture);
  }
  async function confirm(fixture: ComponentFixture<HostComponent>) {
    (byId(fixture.nativeElement, 'send-confirm') as HTMLButtonElement).click();
    await settle(fixture);
  }

  afterEach(() => http.verify());

  it('starts with the e-mail of the supplier', async () => {
    const { el } = await setup();
    expect((byId(el, 'send-email') as HTMLInputElement).value).toBe('ventas@andina.test');
  });

  it('sends by e-mail with the e-mail it was given', async () => {
    const { fixture, host } = await setup();
    await writeEmail(fixture, 'compras@otro.test');
    await confirm(fixture);
    const request = http.expectOne('/api/v1/purchasing/orders/o1/send');
    expect(request.request.body).toEqual({ via: 'EMAIL', email: 'compras@otro.test', expectedUpdatedAt: '2026-11-14T15:00:00.000Z' });
    request.flush(purchaseOrder({ status: 'SENT', sendVia: 'EMAIL', sentToEmail: 'compras@otro.test', canDecide: false }));
    await settle(fixture);
    expect(host.result()?.via).toBe('EMAIL');
    expect(host.open()).toBe(false);
  });

  it('asks for a valid e-mail by e-mail and by both', async () => {
    const { fixture, el } = await setup();
    await writeEmail(fixture, '');
    await confirm(fixture);
    expect(el.textContent).toContain('Escribe el correo del proveedor');
    await writeEmail(fixture, 'no-es-correo');
    await confirm(fixture);
    expect(el.textContent).toContain('El correo no es válido');
    http.expectNone('/api/v1/purchasing/orders/o1/send');
    await pick(fixture, 'Correo e impresión');
    expect(byId(el, 'send-email')).not.toBeNull();
  });

  it('prints without an e-mail', async () => {
    const { fixture, el, host } = await setup();
    await pick(fixture, 'Impresión');
    expect(byId(el, 'send-email')).toBeNull();
    await confirm(fixture);
    const request = http.expectOne('/api/v1/purchasing/orders/o1/send');
    expect(request.request.body).toMatchObject({ via: 'PRINT', email: null });
    request.flush(purchaseOrder({ status: 'SENT', sendVia: 'PRINT', canDecide: false }));
    await settle(fixture);
    expect(host.result()?.via).toBe('PRINT');
  });

  it('shows the server error and stays open', async () => {
    const { fixture, el, host } = await setup();
    await confirm(fixture);
    http.expectOne('/api/v1/purchasing/orders/o1/send').flush({ code: 'INVALID_TRANSITION', message: 'x' }, { status: 409, statusText: 'Conflict' });
    await settle(fixture);
    expect(byId(el, 'send-error')?.textContent).toContain('La orden cambió de estado');
    expect(host.open()).toBe(true);
  });
});
