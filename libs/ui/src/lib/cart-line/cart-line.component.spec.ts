import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { CartLineComponent } from './cart-line.component';

async function render(inputs: Record<string, unknown> = {}) {
  TestBed.configureTestingModule({ imports: [CartLineComponent], providers: [provideZonelessChangeDetection(), provideRouter([])] });
  const fixture = TestBed.createComponent(CartLineComponent);
  const all = { name: 'Rodamiento 6205', code: '6205-2RS', quantity: 2, removeLabel: 'Quitar 6205-2RS', ...inputs };
  for (const [key, value] of Object.entries(all)) fixture.componentRef.setInput(key, value);
  await fixture.whenStable();
  return { fixture, el: fixture.nativeElement as HTMLElement };
}

describe('CartLineComponent', () => {
  it('shows the line and a dash while the total is unknown', async () => {
    const { el } = await render();
    expect(el.textContent).toContain('6205-2RS');
    expect(el.querySelector('.total')?.textContent?.trim()).toBe('—');
  });

  it('reports a new quantity and the removal', async () => {
    const { fixture, el } = await render({ incrementLabel: 'Sumar uno' });
    const changes: number[] = [];
    let removed = 0;
    fixture.componentInstance.quantityChange.subscribe((n) => changes.push(n));
    fixture.componentInstance.remove.subscribe(() => removed++);

    el.querySelector<HTMLButtonElement>('[aria-label="Sumar uno"]')?.click();
    el.querySelector<HTMLButtonElement>('[aria-label="Quitar 6205-2RS"]')?.click();

    expect(changes).toEqual([3]);
    expect(removed).toBe(1);
  });

  it('is read-only when compact', async () => {
    const { el } = await render({ compact: true, quantityText: 'En tu carrito: 2' });
    expect(el.querySelector('rs-qty-stepper')).toBeNull();
    expect(el.textContent).toContain('En tu carrito: 2');
  });
});
