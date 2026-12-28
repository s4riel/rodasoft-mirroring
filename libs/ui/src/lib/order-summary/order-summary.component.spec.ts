import { TestBed } from '@angular/core/testing';
import { OrderSummaryComponent } from './order-summary.component';

describe('OrderSummaryComponent', () => {
  it('shows lines, rows and total, and unfolds from its button', async () => {
    const fixture = TestBed.createComponent(OrderSummaryComponent);
    fixture.componentRef.setInput('heading', 'Resumen');
    fixture.componentRef.setInput('lines', [{ name: 'Rodamiento 6205', detail: '2 × Bs 85,00', total: 'Bs 170,00' }]);
    fixture.componentRef.setInput('rows', [{ label: 'Envío', value: 'A coordinar' }]);
    fixture.componentRef.setInput('totalLabel', 'Total');
    fixture.componentRef.setInput('total', 'Bs 170,00');
    fixture.componentRef.setInput('toggleLabel', 'Ver resumen');
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;

    expect(el.querySelector('li')?.textContent).toContain('2 × Bs 85,00');
    expect(el.querySelector('dl')?.textContent).toContain('A coordinar');
    const toggle = el.querySelector('button') as HTMLButtonElement;
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    toggle.click();
    await fixture.whenStable();
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(el.querySelector('.body')?.classList).toContain('open');
  });
});
