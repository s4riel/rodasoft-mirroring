import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { ChecklistComponent, type ChecklistItem } from './checklist.component';

const items: ChecklistItem[] = [
  { key: 'a', label: 'Mes terminado', state: 'ok' },
  { key: 'b', label: 'Sin eventos en espera', detail: '3 eventos en espera', state: 'blocker', link: { label: 'Ver', route: '/accounting/pending', queryParams: { period: '2026-10' } } },
  { key: 'c', label: 'Sin borradores', detail: '1 borrador', state: 'warning' },
  { key: 'd', label: 'Bancos conciliados', state: 'na' },
];

describe('ChecklistComponent', () => {
  async function render() {
    TestBed.configureTestingModule({ providers: [provideRouter([])] });
    const fixture = TestBed.createComponent(ChecklistComponent);
    fixture.componentRef.setInput('items', items);
    fixture.componentRef.setInput('label', 'Lista de cierre');
    fixture.componentRef.setInput('stateLabels', { ok: 'Cumplido', blocker: 'Bloqueo', warning: 'Aviso', na: 'No aplica' });
    await fixture.whenStable();
    return fixture.nativeElement as HTMLElement;
  }

  it('draws one row per item with its state as a class and as text for screen readers', async () => {
    const el = await render();
    const rows = el.querySelectorAll('li.item');
    expect(rows).toHaveLength(4);
    expect(Array.from(rows).map((row) => row.classList[1])).toEqual(['ok', 'blocker', 'warning', 'na']);
    expect(rows[1].querySelector('.sr-only')?.textContent).toContain('Bloqueo');
    expect(el.querySelector('ul')?.getAttribute('aria-label')).toBe('Lista de cierre');
  });

  it('shows the detail and the link only where the item has them', async () => {
    const el = await render();
    const rows = el.querySelectorAll('li.item');
    expect(rows[0].querySelector('.detail')).toBeNull();
    expect(rows[1].querySelector('.detail')?.textContent).toBe('3 eventos en espera');
    expect(rows[1].querySelector('a.link')?.getAttribute('href')).toBe('/accounting/pending?period=2026-10');
    expect(rows[2].querySelector('a.link')).toBeNull();
  });
});
