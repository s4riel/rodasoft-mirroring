import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ALL_BRANCHES, BranchOption } from '../context-bar/context-bar.component';
import type { RowMenuItem } from '../row-menu/row-menu.component';
import { HeaderComponent } from './header.component';

const BRANCHES: BranchOption[] = [
  { id: 'b1', name: 'Sucursal central (DEMO)' },
  { id: 'b2', name: 'Sucursal norte' },
];

@Component({
  imports: [HeaderComponent],
  template: `
    <rs-header
      [branches]="branches()"
      [allowAll]="allowAll()"
      [(branchId)]="branchId"
      [(query)]="query"
      [notificationCount]="count()"
      branchLabel="Sucursal"
      allLabel="Todas las sucursales"
      searchPlaceholder="Buscar productos, clientes, documentos…"
      helpLabel="Ayuda"
      notificationsLabel="Alertas"
      menuLabel="Abrir menú"
      searchCloseLabel="Cerrar búsqueda"
      userName="Alberto Andia"
      [userAvatarUrl]="avatarUrl()"
      (menuToggle)="menuToggles.set(menuToggles() + 1)"
      userRole="Gerencia"
      (searchSubmit)="submitted.set($event)"
      (searchClick)="clicks.set(clicks() + 1)"
      (helpClick)="clicks.set(clicks() + 1)"
      (notificationsClick)="clicks.set(clicks() + 1)"
      [userMenuItems]="menuItems()"
      (userMenuSelect)="picked.set($event)"
      (userClick)="userClicks.set(userClicks() + 1)" />
  `,
})
class HostComponent {
  branches = signal<BranchOption[]>(BRANCHES);
  allowAll = signal(false);
  branchId = signal<string>('b1');
  query = signal('');
  count = signal(3);
  avatarUrl = signal<string | null>(null);
  submitted = signal<string | null>(null);
  userClicks = signal(0);
  clicks = signal(0);
  menuToggles = signal(0);
  menuItems = signal<RowMenuItem[]>([]);
  picked = signal<string | null>(null);
}

async function setup() {
  const fixture = TestBed.createComponent(HostComponent);
  document.body.appendChild(fixture.nativeElement);
  await fixture.whenStable();
  return { fixture, el: fixture.nativeElement as HTMLElement, host: fixture.componentInstance };
}

describe('HeaderComponent', () => {
  it('shows the branch selector, the unread badge, the user and the initials', async () => {
    const { el } = await setup();
    expect(el.querySelectorAll('option').length).toBe(2);
    expect(el.querySelector('.branch .name')?.textContent).toContain('Sucursal central');
    expect(el.querySelector('.badge')?.textContent).toBe('3');
    expect(el.querySelector('.who strong')?.textContent).toBe('Alberto Andia');
    expect(el.querySelector('.who small')?.textContent).toBe('Gerencia');
    expect(el.querySelector('rs-avatar')?.textContent).toContain('AA');
  });

  it('shows the user photo when there is one and keeps the initials otherwise', async () => {
    const { fixture, el, host } = await setup();
    expect(el.querySelector('rs-avatar img')).toBeNull();
    host.avatarUrl.set('https://lh3.googleusercontent.com/a/photo');
    await fixture.whenStable();
    const img = el.querySelector('rs-avatar img');
    expect(img?.getAttribute('src')).toBe('https://lh3.googleusercontent.com/a/photo');
    expect(img?.getAttribute('referrerpolicy')).toBe('no-referrer');
    img?.dispatchEvent(new Event('error'));
    await fixture.whenStable();
    expect(el.querySelector('rs-avatar img')).toBeNull();
    expect(el.querySelector('rs-avatar')?.textContent).toContain('AA');
  });

  it('turns the selector into a label with a single branch', async () => {
    const { fixture, el, host } = await setup();
    host.branches.set([BRANCHES[0]]);
    await fixture.whenStable();
    expect(el.querySelector('select')).toBeNull();
    expect(el.querySelector('.branch .name')?.textContent).toContain('Sucursal central');
  });

  it('offers all branches, caps the badge at 99+ and hides it at zero', async () => {
    const { fixture, el, host } = await setup();
    host.allowAll.set(true);
    host.branchId.set(ALL_BRANCHES);
    host.count.set(120);
    await fixture.whenStable();
    expect(el.querySelectorAll('option').length).toBe(3);
    expect(el.querySelector('.branch .name')?.textContent).toContain('Todas las sucursales');
    expect(el.querySelector('.badge')?.textContent).toBe('99+');
    host.count.set(0);
    await fixture.whenStable();
    expect(el.querySelector('.badge')).toBeNull();
  });

  it('emits the selected branch', async () => {
    const { fixture, el, host } = await setup();
    const select = el.querySelector('select') as HTMLSelectElement;
    select.value = 'b2';
    select.dispatchEvent(new Event('change'));
    await fixture.whenStable();
    expect(host.branchId()).toBe('b2');
  });

  it('focuses the search with "/" and ignores it inside a text field', async () => {
    const { el } = await setup();
    const input = el.querySelector('input') as HTMLInputElement;
    document.dispatchEvent(new KeyboardEvent('keydown', { key: '/', bubbles: true }));
    expect(document.activeElement).toBe(input);
    input.blur();
    const other = document.createElement('input');
    document.body.appendChild(other);
    other.dispatchEvent(new KeyboardEvent('keydown', { key: '/', bubbles: true }));
    expect(document.activeElement).not.toBe(input);
    other.remove();
  });

  it('emits the click of the search, help and notifications', async () => {
    const { fixture, el, host } = await setup();
    (el.querySelector('input') as HTMLInputElement).click();
    el.querySelectorAll<HTMLButtonElement>('.icon-btn').forEach((b) => b.click());
    await fixture.whenStable();
    expect(host.clicks()).toBe(3);
  });

  it('emits the trimmed query on Enter and the user click', async () => {
    const { fixture, el, host } = await setup();
    const input = el.querySelector('input') as HTMLInputElement;
    input.value = '  6205  ';
    input.dispatchEvent(new Event('input'));
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    (el.querySelector('.user') as HTMLButtonElement).click();
    await fixture.whenStable();
    expect(host.submitted()).toBe('6205');
    expect(host.userClicks()).toBe(1);
  });

  it('opens the user menu, emits the chosen item and closes with Escape or an outside click', async () => {
    const { fixture, el, host } = await setup();
    host.menuItems.set([
      { key: 'account', label: 'Mi cuenta', icon: 'user' },
      { key: 'logout', label: 'Cerrar sesión', icon: 'logout' },
    ]);
    await fixture.whenStable();
    expect(el.querySelector('rs-row-menu')).toBeNull();
    (el.querySelector('.user') as HTMLButtonElement).click();
    await fixture.whenStable();
    expect(el.querySelectorAll('rs-row-menu button[role="menuitem"]').length).toBe(2);
    expect(el.querySelector('.user')?.getAttribute('aria-expanded')).toBe('true');
    el.querySelectorAll<HTMLButtonElement>('rs-row-menu button[role="menuitem"]')[1].click();
    await fixture.whenStable();
    expect(host.picked()).toBe('logout');
    expect(el.querySelector('rs-row-menu')).toBeNull();
    (el.querySelector('.user') as HTMLButtonElement).click();
    await fixture.whenStable();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await fixture.whenStable();
    expect(el.querySelector('rs-row-menu')).toBeNull();
    (el.querySelector('.user') as HTMLButtonElement).click();
    await fixture.whenStable();
    document.body.click();
    await fixture.whenStable();
    expect(el.querySelector('rs-row-menu')).toBeNull();
  });

  it('emits menuToggle from the hamburger', async () => {
    const { el, host, fixture } = await setup();
    (el.querySelector('.menu-btn') as HTMLButtonElement).click();
    await fixture.whenStable();
    expect(host.menuToggles()).toBe(1);
    expect(el.querySelector('.menu-btn')?.getAttribute('aria-label')).toBe('Abrir menú');
  });

  it('opens the collapsed search from its icon and closes it again', async () => {
    const { el, fixture } = await setup();
    const search = el.querySelector('.search') as HTMLElement;
    expect(search.classList.contains('open')).toBe(false);
    (el.querySelector('.search-toggle') as HTMLButtonElement).click();
    await fixture.whenStable();
    expect(search.classList.contains('open')).toBe(true);
    (el.querySelector('.search-close') as HTMLButtonElement).click();
    await fixture.whenStable();
    expect(search.classList.contains('open')).toBe(false);
  });
});
