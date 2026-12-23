import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { MeasureCheckComponent } from './measure-check.component';

describe('MeasureCheckComponent', () => {
  async function render(dimensions = { d: 25, D: 52, B: 15 as number | null }) {
    TestBed.configureTestingModule({ imports: [MeasureCheckComponent], providers: [provideRouter([])] });
    const fixture = TestBed.createComponent(MeasureCheckComponent);
    fixture.componentRef.setInput('product', dimensions);
    fixture.componentRef.setInput('whatsappHref', 'https://wa.me/1');
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;
    const type = async (index: number, value: string) => {
      const input = el.querySelectorAll('input')[index];
      input.value = value;
      input.dispatchEvent(new Event('input'));
      await fixture.whenStable();
    };
    return { el, type };
  }

  it('says match per measure and overall, accepting comma decimals and caliper error', async () => {
    const { el, type } = await render();
    await type(0, '25,2');
    expect(el.textContent).toContain('Coincide');
    expect(el.textContent).not.toContain('Las medidas coinciden');
    await type(1, '51.9');
    await type(2, '15');
    expect(el.textContent).toContain('Las medidas coinciden');
    expect(el.textContent).toContain('no confirman el sello');
    expect(el.querySelector('a[href^="/productos"]')).toBeNull();
  });

  it('offers the products of the typed size when it does not match', async () => {
    const { el, type } = await render();
    await type(0, '30');
    await type(1, '62');
    const link = el.querySelector<HTMLAnchorElement>('a[href^="/productos"]');
    expect(el.textContent).toContain('No coincide');
    expect(link?.getAttribute('href')).toBe('/productos?d=30&D=62');
  });

  it('asks only for the measures the product has and flags what is not a number', async () => {
    const { el, type } = await render({ d: 25, D: 52, B: null });
    expect(el.querySelectorAll('input')).toHaveLength(2);
    await type(0, 'abc');
    expect(el.textContent).toContain('Escribe solo el número');
  });
});
