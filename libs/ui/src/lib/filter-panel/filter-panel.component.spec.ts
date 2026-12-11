import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { FilterPanelComponent } from './filter-panel.component';

@Component({
  imports: [FilterPanelComponent],
  template: `
    <rs-filter-panel label="Filtros" applyLabel="Aplicar" clearLabel="Limpiar" closeLabel="Cerrar" removeLabel="Quitar" [activeCount]="2" [chips]="chips()" (chipRemoved)="removed.set($event)">
      <select class="f"><option>Todos</option></select>
    </rs-filter-panel>
  `,
})
class HostComponent {
  chips = signal([{ key: 'state', label: 'Emitida' }]);
  removed = signal('');
}

function mockViewport(matches: boolean) {
  window.matchMedia = ((query: string) => ({ matches, media: query, addEventListener: () => undefined, removeEventListener: () => undefined })) as never;
}

describe('FilterPanelComponent', () => {
  const original = window.matchMedia;
  afterEach(() => (window.matchMedia = original));

  it('shows the filters inline from md', async () => {
    mockViewport(true);
    const fixture = TestBed.createComponent(HostComponent);
    await fixture.whenStable();
    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelector('.trigger')).toBeNull();
    expect(el.querySelector('select.f')).not.toBeNull();
  });

  it('collapses them behind a "Filtros (n)" button below md, opens the drawer and shows the applied chips', async () => {
    mockViewport(false);
    const fixture = TestBed.createComponent(HostComponent);
    await fixture.whenStable();
    const el: HTMLElement = fixture.nativeElement;
    const trigger = el.querySelector('.trigger') as HTMLButtonElement;
    expect(trigger.textContent).toContain('Filtros (2)');
    expect(el.querySelector('rs-filter-chip')).not.toBeNull();
    expect(el.querySelector('select.f')).toBeNull();
    trigger.click();
    await fixture.whenStable();
    expect(el.querySelector('rs-drawer .drawer-filters select.f')).not.toBeNull();
  });
});
