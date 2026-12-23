import { TestBed } from '@angular/core/testing';
import { SpecListComponent } from './spec-list.component';

describe('SpecListComponent', () => {
  async function render() {
    const fixture = TestBed.createComponent(SpecListComponent);
    fixture.componentRef.setInput('essential', [{ label: 'Sello', value: '2RS', help: 'Tapas de goma' }, { label: 'Peso', value: '0,13 kg', help: null }]);
    fixture.componentRef.setInput('advanced', [{ label: 'Carga C', value: '17 kN', help: 'Girando' }]);
    await fixture.whenStable();
    return fixture.nativeElement as HTMLElement;
  }

  it('shows each explanation only when there is one', async () => {
    const el = await render();
    expect(el.querySelectorAll('.help')).toHaveLength(2);
    expect(el.textContent).toContain('Tapas de goma');
  });

  it('keeps the advanced data in the HTML, closed', async () => {
    const el = await render();
    const details = el.querySelector('details') as HTMLDetailsElement;
    expect(details.open).toBe(false);
    expect(details.textContent).toContain('17 kN');
    expect(details.querySelector('summary')?.textContent).toContain('Ver datos técnicos');
  });
});
