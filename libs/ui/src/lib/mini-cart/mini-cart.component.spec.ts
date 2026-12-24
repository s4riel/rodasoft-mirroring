import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { MiniCartComponent } from './mini-cart.component';

describe('MiniCartComponent', () => {
  async function render() {
    TestBed.configureTestingModule({ imports: [MiniCartComponent], providers: [provideZonelessChangeDetection(), provideRouter([])] });
    const fixture = TestBed.createComponent(MiniCartComponent);
    const inputs = { open: true, heading: 'Agregado', subtotalLabel: 'Subtotal', subtotal: 'Bs 170,00', viewLabel: 'Ver carrito', viewLink: '/carrito', continueLabel: 'Seguir comprando' };
    for (const [key, value] of Object.entries(inputs)) fixture.componentRef.setInput(key, value);
    await fixture.whenStable();
    return { fixture, el: fixture.nativeElement as HTMLElement };
  }

  it('shows the subtotal and the way to the cart', async () => {
    const { el } = await render();
    expect(el.textContent).toContain('Bs 170,00');
    expect(el.querySelector('a[href="/carrito"]')?.textContent).toContain('Ver carrito');
  });

  it('closes on "keep buying"', async () => {
    const { fixture, el } = await render();
    Array.from(el.querySelectorAll('button'))
      .find((b) => b.textContent?.includes('Seguir comprando'))
      ?.click();
    await fixture.whenStable();
    expect(fixture.componentInstance.open()).toBe(false);
  });
});
