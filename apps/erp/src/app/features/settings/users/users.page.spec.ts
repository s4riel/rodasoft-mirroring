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
  invitationExpiresAt: null,
  invitationExpired: false,
  isSelf: false,
  ...over,
});
const role = (over: Partial<RoleItem> = {}): RoleItem => ({ id: 'r-seller', key: 'seller', name: 'Vendedor', description: null, isSystem: true, userCount: 1, permissions: [], ...over });

describe('UsersPage (HU-CFG-02)', () => {
  async function open(users: SettingsUserItem[], granted: readonly string[] = SETTINGS_ADMIN) {
    TestBed.configureTestingModule({
      providers: [...settingsProviders(granted), { provide: ContextStore, useValue: { branches: signal([{ id: 'b1', name: 'Casa matriz' }, { id: 'b2', name: 'Sucursal Norte' }]) } }],
    });
    const fixture = TestBed.createComponent(UsersPage);
    fixture.detectChanges();
    httpOf().expectOne('/api/v1/settings/roles').flush([role(), role({ id: 'r-admin', key: 'admin', name: 'Administrador' })]);
    httpOf().expectOne((r) => r.url === '/api/v1/settings/users').flush(users);
    fixture.detectChanges();
    return fixture;
  }
  const el = (fixture: Awaited<ReturnType<typeof open>>) => fixture.nativeElement as HTMLElement;
  afterEach(() => httpOf().verify());

  it('lists who is in the company with role, branches and state', async () => {
    const fixture = await open([user(), user({ membershipId: 'm2', email: 'beto@rodalaser.test', name: 'Beto', status: 'INVITED', allBranches: true, invitationExpiresAt: '2026-12-05T10:00:00.000Z' })]);
    const content = text(el(fixture));
    expect(content).toContain('Ana Ventas');
    expect(content).toContain('Vendedor');
    expect(content).toContain('Casa matriz');
    expect(content).toContain('Activo');
    expect(content).toContain('Invitado');
    expect(content).toContain('Todas');
  });

  it('shows "Invitación vencida" for an invitation whose link stopped working, with a way to resend it', async () => {
    const fixture = await open([user({ status: 'INVITED', invitationExpired: true })]);
    expect(text(el(fixture))).toContain('Invitación vencida');
    (el(fixture).querySelector('[data-testid="user-resend-ana@rodalaser.test"]') as HTMLButtonElement).click();
    const request = httpOf().expectOne('/api/v1/settings/users/m1/resend-invitation');
    expect(request.request.method).toBe('POST');
    request.flush(user());
    httpOf().expectOne((r) => r.url === '/api/v1/settings/users').flush([]);
  });

  it('sends the invitation with e-mail, name, role and branches', async () => {
    const fixture = await open([]);
    (el(fixture).querySelector('[data-testid="user-invite"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    const type = (testId: string, value: string) => {
      const input = document.querySelector(`[data-testid="${testId}"]`) as HTMLInputElement;
      input.value = value;
      input.dispatchEvent(new Event('input'));
    };
    type('user-email', 'Nueva@Rodalaser.test');
    type('user-name', 'Nueva Persona');
    const page = fixture.componentInstance as unknown as { set(key: string, value: unknown): void };
    page.set('roleId', 'r-seller');
    fixture.detectChanges();
    (document.querySelector('[data-testid="user-save"]') as HTMLButtonElement).click();
    const request = httpOf().expectOne('/api/v1/settings/users/invitations');
    expect(request.request.method).toBe('POST');
    expect(request.request.body).toEqual({ email: 'nueva@rodalaser.test', name: 'Nueva Persona', roleId: 'r-seller', allBranches: true, branchIds: [] });
    request.flush(user());
    httpOf().expectOne((r) => r.url === '/api/v1/settings/users').flush([]);
  });

  it('asks for a valid e-mail, a name and a role before sending', async () => {
    const fixture = await open([]);
    (el(fixture).querySelector('[data-testid="user-invite"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    (document.querySelector('[data-testid="user-save"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    const content = text(document.body);
    expect(content).toContain('Escribe un correo válido.');
    expect(content).toContain('Escribe el nombre.');
    expect(content).toContain('Elige un rol.');
    httpOf().expectNone('/api/v1/settings/users/invitations');
  });

  it('tells in Spanish that the last administrator cannot be deactivated', async () => {
    const fixture = await open([user({ roleName: 'Administrador' })]);
    (el(fixture).querySelector('[data-testid="user-toggle-ana@rodalaser.test"]') as HTMLButtonElement).click();
    httpOf().expectOne('/api/v1/settings/users/m1/deactivate').flush({ code: 'LAST_ADMIN', message: 'x' }, { status: 409, statusText: 'Conflict' });
    fixture.detectChanges();
    expect(TestBed.inject(ToastService).toasts().map((toast) => toast.message)).toContain('Debe quedar al menos un administrador activo con acceso a todo.');
  });

  it('does not offer to deactivate yourself', async () => {
    const fixture = await open([user({ isSelf: true })]);
    expect(el(fixture).querySelector('[data-testid="user-toggle-ana@rodalaser.test"]')).toBeNull();
    expect(el(fixture).querySelector('[data-testid="user-edit-ana@rodalaser.test"]')).not.toBeNull();
  });

  it('hides the invitation and the row actions from who can only view users', async () => {
    const fixture = await open([user()], ['settings.users.view']);
    expect(el(fixture).querySelector('[data-testid="user-invite"]')).toBeNull();
    expect(el(fixture).querySelector('[data-testid="user-edit-ana@rodalaser.test"]')).toBeNull();
    expect(text(el(fixture))).toContain('Ana Ventas');
  });
});
