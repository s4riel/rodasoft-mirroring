import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { RoleItem, SettingsUserItem } from '@rodasoft/domain';
import { ToastService } from '@rodasoft/ui';
import { ContextStore } from '../../../core/context.store';
import { http as httpOf, SETTINGS_ADMIN, settingsProviders, text } from '../settings.testing';
import { UsersPage } from './users.page';

const user = (over: Partial<SettingsUserItem> = {}): SettingsUserItem => ({
  membershipId: 'm1',
  userId: 'u1',
  name: 'Ana Ventas',
  email: 'ana@rodalaser.test',
  avatarUrl: null,
  roleId: 'r-seller',
  roleName: 'Vendedor',
  allBranches: false,
  branches: [{ id: 'b1', name: 'Casa matriz' }],
  status: 'ACTIVE',
  lastLoginAt: '2026-12-01T14:00:00.000Z',
  requestedAt: null,
  lockedUntil: null,
  isAdmin: false,
  isSelf: false,
  ...over,
});
const request = (over: Partial<SettingsUserItem> = {}): SettingsUserItem =>
  user({ membershipId: 'm2', userId: 'u2', name: 'Beto Nuevo', email: 'beto@gmail.test', roleId: null, roleName: null, allBranches: false, branches: [], status: 'PENDING', lastLoginAt: null, requestedAt: '2026-12-15T14:00:00.000Z', ...over });
const role = (over: Partial<RoleItem> = {}): RoleItem => ({ id: 'r-seller', key: 'seller', name: 'Vendedor', description: null, isSystem: true, userCount: 1, permissions: [], ...over });

const isList = (status?: string) => (r: { url: string; params: { get(k: string): string | null } }) => r.url === '/api/v1/settings/users' && r.params.get('status') === (status ?? null);

describe('UsersPage (HU-CFG-02, HU-BC-14)', () => {
  async function open(users: SettingsUserItem[], granted: readonly string[] = SETTINGS_ADMIN, pending: SettingsUserItem[] = []) {
    TestBed.configureTestingModule({
      providers: [...settingsProviders(granted), { provide: ContextStore, useValue: { branches: signal([{ id: 'b1', name: 'Casa matriz' }, { id: 'b2', name: 'Sucursal Norte' }]) } }],
    });
    const fixture = TestBed.createComponent(UsersPage);
    fixture.detectChanges();
    httpOf().expectOne('/api/v1/settings/roles').flush([role(), role({ id: 'r-admin', key: 'admin', name: 'Administrador' })]);
    flushLoad(users, pending);
    fixture.detectChanges();
    return fixture;
  }
  /** One load: the list, the badge count and the pending block. */
  function flushLoad(users: SettingsUserItem[], pending: SettingsUserItem[] = []) {
    httpOf().expectOne(isList()).flush([...users, ...pending]);
    httpOf().expectOne('/api/v1/settings/users/pending-count').flush({ count: pending.length });
    httpOf().expectOne(isList('PENDING')).flush(pending);
  }
  const el = (fixture: Awaited<ReturnType<typeof open>>) => fixture.nativeElement as HTMLElement;
  /** Opens the three-dots menu of the row of `name` and returns the testids of its items, in order. */
  function openMenu(fixture: Awaited<ReturnType<typeof open>>, name: string): string[] {
    (el(fixture).querySelector(`rs-row-action button[aria-label="Acciones de ${name}"]`) as HTMLButtonElement).click();
    fixture.detectChanges();
    return Array.from(el(fixture).querySelectorAll('rs-row-menu button[role="menuitem"]')).map((item) => item.getAttribute('data-testid') ?? '');
  }
  /** Opens the menu of the row and chooses the item. */
  function choose(fixture: Awaited<ReturnType<typeof open>>, name: string, testId: string) {
    openMenu(fixture, name);
    (el(fixture).querySelector(`rs-row-menu [data-testid="${testId}"]`) as HTMLButtonElement).click();
    fixture.detectChanges();
  }
  afterEach(() => httpOf().verify());

  it('lists who is in the company with role, branches and state', async () => {
    const fixture = await open([user(), user({ membershipId: 'm3', email: 'carla@rodalaser.test', name: 'Carla', status: 'REJECTED', allBranches: true })]);
    const content = text(el(fixture));
    expect(content).toContain('Ana Ventas');
    expect(content).toContain('Vendedor');
    expect(content).toContain('Casa matriz');
    expect(content).toContain('Activo');
    expect(content).toContain('Rechazado');
    expect(content).toContain('Todas');
    expect(content).not.toContain('Invitar');
    expect(content).not.toContain('Bloqueado');
    expect(el(fixture).querySelector('[data-testid^="user-password-"]')).toBeNull();
  });

  it('groups the actions of a row in a three-dots menu with the destructive one last', async () => {
    const fixture = await open([user({ isAdmin: true, lockedUntil: '2026-12-16T15:00:00.000Z' })]);
    expect(el(fixture).querySelectorAll('rs-doc-table button[rsButton]').length).toBe(0);
    expect(openMenu(fixture, 'Ana Ventas')).toEqual([
      'user-edit-ana@rodalaser.test',
      'user-unlock-ana@rodalaser.test',
      'user-sessions-ana@rodalaser.test',
      'user-password-ana@rodalaser.test',
      'user-toggle-ana@rodalaser.test',
    ]);
    const last = el(fixture).querySelector('rs-row-menu button[role="menuitem"]:last-of-type') as HTMLElement;
    expect(last.classList.contains('danger')).toBe(true);
  });

  it('offers the four statuses in the filter', async () => {
    const fixture = await open([]);
    const page = fixture.componentInstance as unknown as { statusOptions: { label: string }[] };
    expect(page.statusOptions.map((o) => o.label)).toEqual(['Todos los estados', 'Activo', 'Pendiente', 'Rechazado', 'Inactivo']);
  });

  it('shows the pending requests in their own block, once, with who asked and when', async () => {
    const fixture = await open([user()], SETTINGS_ADMIN, [request()]);
    const block = el(fixture).querySelector('[data-testid="pending-block"]')!;
    expect(text(block)).toContain('Solicitudes pendientes (1)');
    expect(text(block)).toContain('Beto Nuevo');
    expect(text(block)).toContain('beto@gmail.test');
    expect(text(block)).toContain('Solicitó el');
    // not repeated in the table below
    expect((text(el(fixture)).match(/Beto Nuevo/g) ?? []).length).toBe(1);
  });

  it('enables a request: the role is required, then it posts role and branches', async () => {
    const fixture = await open([user()], SETTINGS_ADMIN, [request()]);
    (el(fixture).querySelector('[data-testid="user-approve-beto@gmail.test"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(text(document.body)).toContain('Habilitar usuario');
    (document.querySelector('[data-testid="user-save"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(text(document.body)).toContain('Elige un rol.');
    httpOf().expectNone('/api/v1/settings/users/m2/approve');
    const page = fixture.componentInstance as unknown as { set(key: string, value: unknown): void };
    page.set('roleId', 'r-seller');
    page.set('allBranches', false);
    page.set('branchIds', ['b2']);
    fixture.detectChanges();
    (document.querySelector('[data-testid="user-save"]') as HTMLButtonElement).click();
    const call = httpOf().expectOne('/api/v1/settings/users/m2/approve');
    expect(call.request.method).toBe('POST');
    expect(call.request.body).toEqual({ roleId: 'r-seller', allBranches: false, branchIds: ['b2'] });
    call.flush(user({ membershipId: 'm2' }));
    flushLoad([user(), user({ membershipId: 'm2', email: 'beto@gmail.test', name: 'Beto Nuevo' })]);
    fixture.detectChanges();
    expect(TestBed.inject(ToastService).toasts().map((toast) => toast.message)).toContain('Usuario habilitado.');
  });

  it('rejects a request only after confirming', async () => {
    const fixture = await open([], SETTINGS_ADMIN, [request()]);
    (el(fixture).querySelector('[data-testid="user-reject-beto@gmail.test"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(text(document.body)).toContain('¿Rechazar la solicitud?');
    httpOf().expectNone('/api/v1/settings/users/m2/reject');
    (document.querySelector('[data-testid="user-reject-confirm"]') as HTMLButtonElement).click();
    const call = httpOf().expectOne('/api/v1/settings/users/m2/reject');
    expect(call.request.method).toBe('POST');
    call.flush(request({ status: 'REJECTED' }));
    flushLoad([request({ status: 'REJECTED' })]);
  });

  it('removes a rejected request so the person can ask again', async () => {
    const fixture = await open([request({ status: 'REJECTED' })]);
    choose(fixture, 'Beto Nuevo', 'user-remove-beto@gmail.test');
    const call = httpOf().expectOne('/api/v1/settings/users/m2/request');
    expect(call.request.method).toBe('DELETE');
    call.flush(null, { status: 204, statusText: 'No Content' });
    flushLoad([]);
  });

  it('hides the approval buttons from who can only view users', async () => {
    const fixture = await open([user()], ['settings.users.view'], [request()]);
    expect(text(el(fixture))).toContain('Beto Nuevo');
    expect(el(fixture).querySelector('[data-testid="user-approve-beto@gmail.test"]')).toBeNull();
    expect(el(fixture).querySelector('[data-testid="user-reject-beto@gmail.test"]')).toBeNull();
    expect(el(fixture).querySelector('rs-row-action')).toBeNull();
  });

  it('edits the role and branches of an active user', async () => {
    const fixture = await open([user()]);
    choose(fixture, 'Ana Ventas', 'user-edit-ana@rodalaser.test');
    fixture.detectChanges();
    expect(text(document.body)).toContain('Editar usuario');
    (document.querySelector('[data-testid="user-save"]') as HTMLButtonElement).click();
    const call = httpOf().expectOne('/api/v1/settings/users/m1');
    expect(call.request.method).toBe('PATCH');
    expect(call.request.body).toEqual({ roleId: 'r-seller', allBranches: false, branchIds: ['b1'] });
    call.flush(user());
    flushLoad([user()]);
  });

  it('tells in Spanish that the last administrator cannot be deactivated', async () => {
    const fixture = await open([user({ roleName: 'Administrador' })]);
    choose(fixture, 'Ana Ventas', 'user-toggle-ana@rodalaser.test');
    httpOf().expectOne('/api/v1/settings/users/m1/deactivate').flush({ code: 'LAST_ADMIN', message: 'x' }, { status: 409, statusText: 'Conflict' });
    fixture.detectChanges();
    expect(TestBed.inject(ToastService).toasts().map((toast) => toast.message)).toContain('Debe quedar al menos un administrador activo con acceso a todo.');
  });

  it('does not offer to deactivate yourself', async () => {
    const fixture = await open([user({ isSelf: true })]);
    const items = openMenu(fixture, 'Ana Ventas');
    expect(items).not.toContain('user-toggle-ana@rodalaser.test');
    expect(items).toContain('user-edit-ana@rodalaser.test');
  });

  it('reactivates only a deactivated user', async () => {
    const fixture = await open([user({ status: 'INACTIVE' })]);
    expect(openMenu(fixture, 'Ana Ventas')).toEqual(['user-toggle-ana@rodalaser.test']);
    (el(fixture).querySelector('rs-row-menu [data-testid="user-toggle-ana@rodalaser.test"]') as HTMLButtonElement).click();
    httpOf().expectOne('/api/v1/settings/users/m1/reactivate').flush(user());
    flushLoad([user()]);
  });

  it('closes the sessions of another user, but not your own (HU-BC-12)', async () => {
    const fixture = await open([user(), user({ membershipId: 'm9', email: 'yo@rodalaser.test', name: 'Yo Mismo', isSelf: true })]);
    expect(openMenu(fixture, 'Yo Mismo')).not.toContain('user-sessions-yo@rodalaser.test');
    choose(fixture, 'Ana Ventas', 'user-sessions-ana@rodalaser.test');
    fixture.detectChanges();
    (document.querySelector('[data-testid="user-sessions-confirm"]') as HTMLButtonElement).click();
    const call = httpOf().expectOne('/api/v1/settings/users/m1/sessions/revoke');
    expect(call.request.method).toBe('POST');
    call.flush(user());
    fixture.detectChanges();
    expect(TestBed.inject(ToastService).toasts().map((toast) => toast.message)).toContain('Sesiones cerradas.');
  });

  it('shows "Bloqueado" and unlocks with one click (HU-BC-13)', async () => {
    const fixture = await open([user({ isAdmin: true, lockedUntil: '2026-12-16T15:00:00.000Z' })]);
    expect(text(el(fixture))).toContain('Bloqueado');
    choose(fixture, 'Ana Ventas', 'user-unlock-ana@rodalaser.test');
    const call = httpOf().expectOne('/api/v1/settings/users/m1/unlock');
    expect(call.request.method).toBe('POST');
    call.flush(user());
    flushLoad([user()]);
  });

  it('sets a temporary password for another administrator, shows it once and then forgets it', async () => {
    const fixture = await open([user({ isAdmin: true, roleName: 'Administrador' }), user({ membershipId: 'm9', email: 'yo@rodalaser.test', name: 'Yo Mismo', isAdmin: true, isSelf: true })]);
    expect(openMenu(fixture, 'Yo Mismo')).not.toContain('user-password-yo@rodalaser.test');
    choose(fixture, 'Ana Ventas', 'user-password-ana@rodalaser.test');
    fixture.detectChanges();
    expect(text(document.body)).toContain('¿Establecer una contraseña temporal?');
    httpOf().expectNone('/api/v1/settings/users/m1/password');
    (document.querySelector('[data-testid="user-password-confirm"]') as HTMLButtonElement).click();
    const call = httpOf().expectOne('/api/v1/settings/users/m1/password');
    expect(call.request.method).toBe('POST');
    call.flush({ password: 'Abcd2345Efgh6789' });
    fixture.detectChanges();
    expect(text(document.querySelector('[data-testid="user-password-value"]'))).toBe('Abcd2345Efgh6789');
    (document.querySelector('[data-testid="user-password-done"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(document.querySelector('[data-testid="user-password-value"]')?.textContent?.trim() ?? '').toBe('');
  });

  it('offers the temporary password only to who also manages roles, and only for administrators', async () => {
    const withoutRoles = await open([user({ isAdmin: true })], SETTINGS_ADMIN.filter((p) => p !== 'settings.roles.manage'));
    expect(openMenu(withoutRoles, 'Ana Ventas')).not.toContain('user-password-ana@rodalaser.test');
  });
});
