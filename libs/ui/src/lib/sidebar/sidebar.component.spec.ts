import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { NavBack, NavGroup, SidebarComponent, SidebarMode } from './sidebar.component';

const GROUPS: NavGroup[] = [
  {
    label: 'Operación diaria',
    items: [
      { label: 'Inicio', icon: 'home', route: '/', current: true },
      { label: 'Inventario', icon: 'inventory', route: '/inventory', badge: 3 },
    ],
  },
  {
    label: 'Canales y control',
    items: [{ label: 'Configuración', icon: 'settings', route: '/settings', disabled: true }],
  },
];

@Component({
  imports: [SidebarComponent],
  template: `
    <rs-sidebar [groups]="groups" [back]="back()" brandName="Rodalaser" navLabel="Módulos" [mode]="mode()" [(open)]="open" (closed)="closedCount.set(closedCount() + 1)">
      <p rsSidebarFooter>v1.0</p>
    </rs-sidebar>
  `,
})
class HostComponent {
  groups = GROUPS;
  mode = signal<SidebarMode>('expanded');
  back = signal<NavBack | null>(null);
  open = signal(false);
  closedCount = signal(0);
}

describe('SidebarComponent', () => {
  beforeEach(() => TestBed.configureTestingModule({ providers: [provideRouter([{ path: '**', component: HostComponent }])] }));

  it('renders groups, items, the current indicator and the projected footer', async () => {
    const fixture = TestBed.createComponent(HostComponent);
    await fixture.whenStable();
    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelectorAll('.group').length).toBe(2);
    expect(el.querySelectorAll('.item').length).toBe(3);
    const current = el.querySelector('a.item.current') as HTMLElement;
    expect(current.textContent).toContain('Inicio');
    expect(current.getAttribute('aria-current')).toBe('page');
    expect(current.querySelector('.indicator')).not.toBeNull();
    expect(el.querySelector('.badge')?.textContent).toContain('3');
    expect(el.querySelector('nav')?.getAttribute('aria-label')).toBe('Módulos');
    expect(el.querySelector('.footer')?.textContent).toContain('v1.0');
    expect(el.querySelector('.wordmark')?.textContent).toContain('Rodalaser');
  });

  it('draws the way out of a section above the groups, with its label in rail mode', async () => {
    const fixture = TestBed.createComponent(HostComponent);
    await fixture.whenStable();
    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelector('a.back')).toBeNull();
    fixture.componentInstance.back.set({ label: 'Salir de Reportes', route: '/' });
    fixture.componentInstance.mode.set('rail');
    await fixture.whenStable();
    const back = el.querySelector('nav > a.back') as HTMLAnchorElement;
    expect(back.textContent).toContain('Salir de Reportes');
    expect(back.getAttribute('href')).toBe('/');
    expect(back.getAttribute('aria-label')).toBe('Salir de Reportes');
    expect(el.querySelector('nav')?.firstElementChild).toBe(back);
  });

  it('renders disabled items as non-interactive', async () => {
    const fixture = TestBed.createComponent(HostComponent);
    await fixture.whenStable();
    const disabled = fixture.nativeElement.querySelector('.item.disabled') as HTMLElement;
    expect(disabled.tagName).toBe('SPAN');
    expect(disabled.getAttribute('aria-disabled')).toBe('true');
  });

  it('rail mode exposes the label through aria-label and title', async () => {
    const fixture = TestBed.createComponent(HostComponent);
    fixture.componentInstance.mode.set('rail');
    await fixture.whenStable();
    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelector('rs-sidebar')?.getAttribute('data-mode')).toBe('rail');
    const link = el.querySelectorAll('a.item')[1] as HTMLElement;
    expect(link.getAttribute('aria-label')).toBe('Inventario');
    expect(link.getAttribute('title')).toBe('Inventario');
  });

  it('overlay mode is inert while closed and closes with Escape, the scrim and a link', async () => {
    const fixture = TestBed.createComponent(HostComponent);
    const host = fixture.componentInstance;
    host.mode.set('overlay');
    await fixture.whenStable();
    const el: HTMLElement = fixture.nativeElement;
    const sidebar = el.querySelector('rs-sidebar') as HTMLElement;
    expect(sidebar.hasAttribute('inert')).toBe(true);

    host.open.set(true);
    await fixture.whenStable();
    expect(sidebar.hasAttribute('inert')).toBe(false);
    expect(sidebar.classList.contains('open')).toBe(true);

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    await fixture.whenStable();
    expect(host.open()).toBe(false);
    expect(host.closedCount()).toBe(1);

    host.open.set(true);
    await fixture.whenStable();
    (el.querySelector('.scrim') as HTMLElement).click();
    await fixture.whenStable();
    expect(host.open()).toBe(false);

    host.open.set(true);
    await fixture.whenStable();
    (el.querySelectorAll('a.item')[1] as HTMLElement).click();
    await fixture.whenStable();
    expect(host.open()).toBe(false);
    expect(host.closedCount()).toBe(3);
  });
});
