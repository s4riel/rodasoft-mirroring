import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { SectionNavComponent, type SectionNavGroup } from './section-nav.component';

@Component({ template: '' })
class BlankComponent {}

const GROUPS: SectionNavGroup[] = [
  {
    key: 'inventory',
    label: 'Inventario',
    icon: 'inventory',
    items: [
      { key: 'valuation', label: 'Stock valorizado', route: '/reports/inventory/valuation' },
      { key: 'turnover', label: 'Rotación', route: '/reports/inventory/turnover' },
    ],
  },
  { key: 'audit', label: 'Auditoría', icon: 'eye', items: [{ key: 'audit', label: 'Auditoría', route: '/reports/audit' }] },
];

@Component({
  imports: [SectionNavComponent],
  template: `<rs-section-nav [groups]="groups" label="Reportes" searchable searchPlaceholder="Buscar reporte" />`,
})
class HostComponent {
  groups = GROUPS;
}

describe('SectionNavComponent', () => {
  async function render(url = '/reports/inventory/turnover') {
    TestBed.configureTestingModule({ providers: [provideRouter([{ path: '**', component: BlankComponent }])] });
    await TestBed.inject(Router).navigateByUrl(url);
    const fixture = TestBed.createComponent(HostComponent);
    await fixture.whenStable();
    return fixture;
  }
  const texts = (el: HTMLElement, selector: string) => Array.from(el.querySelectorAll(selector)).map((n) => (n.textContent ?? '').trim());

  it('lists every group and page as links, with the current one marked', async () => {
    const el = (await render()).nativeElement as HTMLElement;
    expect(el.querySelector('nav')?.getAttribute('aria-label')).toBe('Reportes');
    expect(texts(el, '.group-title')).toEqual(['Inventario', 'Auditoría']);
    expect(texts(el, 'a.item')).toEqual(['Stock valorizado', 'Rotación', 'Auditoría']);
    const current = el.querySelector('a.item.current');
    expect(current?.textContent?.trim()).toBe('Rotación');
    expect(current?.getAttribute('aria-current')).toBe('page');
  });

  it('names the current page on the collapsed button and unfolds the list', async () => {
    const fixture = await render();
    const el = fixture.nativeElement as HTMLElement;
    const toggle = el.querySelector<HTMLButtonElement>('.toggle');
    expect(toggle?.textContent?.trim()).toBe('Inventario · Rotación');
    expect(toggle?.getAttribute('aria-expanded')).toBe('false');
    toggle?.click();
    await fixture.whenStable();
    expect(toggle?.getAttribute('aria-expanded')).toBe('true');
    expect(el.querySelector('rs-section-nav')?.classList).toContain('open');
  });

  it('uses the group name alone when the group is a single page of the same name', async () => {
    const el = (await render('/reports/audit')).nativeElement as HTMLElement;
    expect(el.querySelector('.toggle')?.textContent?.trim()).toBe('Auditoría');
  });

  it('filters pages by name, ignoring accents and case, and says when nothing matches', async () => {
    const fixture = await render();
    const el = fixture.nativeElement as HTMLElement;
    const input = el.querySelector<HTMLInputElement>('input[type="search"]');
    input!.value = 'ROTACION';
    input!.dispatchEvent(new Event('input'));
    await fixture.whenStable();
    expect(texts(el, 'a.item')).toEqual(['Rotación']);
    input!.value = 'zzz';
    input!.dispatchEvent(new Event('input'));
    await fixture.whenStable();
    expect(el.querySelector('.none')?.textContent?.trim()).toBe('Sin resultados');
  });

  it('keeps a whole group when the search matches its name', async () => {
    const fixture = await render();
    const el = fixture.nativeElement as HTMLElement;
    const input = el.querySelector<HTMLInputElement>('input[type="search"]');
    input!.value = 'inventario';
    input!.dispatchEvent(new Event('input'));
    await fixture.whenStable();
    expect(texts(el, 'a.item')).toEqual(['Stock valorizado', 'Rotación']);
  });
});
