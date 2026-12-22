import { TestBed } from '@angular/core/testing';
import { StoreStateComponent, type StoreStateScene } from './store-state.component';

async function render(inputs: Record<string, string>): Promise<HTMLElement> {
  const fixture = TestBed.createComponent(StoreStateComponent);
  for (const [name, value] of Object.entries(inputs)) fixture.componentRef.setInput(name, value);
  await fixture.whenStable();
  return fixture.nativeElement;
}

describe('StoreStateComponent', () => {
  it('shows the message and hides the drawing from screen readers', async () => {
    const el = await render({ heading: 'Sin resultados', description: 'Prueba otra medida', eyebrow: 'Catálogo' });
    expect(el.querySelector('h2')?.textContent).toBe('Sin resultados');
    expect(el.querySelector('.description')?.textContent).toBe('Prueba otra medida');
    expect(el.querySelector('.eyebrow')?.textContent).toBe('Catálogo');
    expect(el.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
  });

  it.each<[StoreStateScene, number, number]>([
    ['missing', 1, 0],
    ['broken', 0, 1],
    ['assembly', 4, 0],
  ])('draws the %s scene', async (scene, emptySlots, gaps) => {
    const el = await render({ heading: 'x', scene });
    expect(el.querySelectorAll('.slot')).toHaveLength(emptySlots);
    expect(el.querySelectorAll('.ball')).toHaveLength(9 - emptySlots);
    expect(el.querySelectorAll('.gap')).toHaveLength(gaps);
  });
});
