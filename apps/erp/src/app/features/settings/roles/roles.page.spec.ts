import { TestBed } from '@angular/core/testing';
import type { PermissionGroup, RoleItem } from '@rodasoft/domain';
import { chooseRowItem, http as httpOf, openRowMenu, SETTINGS_ADMIN, settingsProviders, text } from '../settings.testing';
import { RolesPage } from './roles.page';

const GROUPS: PermissionGroup[] = [
  {
    module: 'sales',
    label: 'Ventas y POS',
    permissions: [
      { key: 'sales.quotes.manage', label: 'Gestionar cotizaciones' },
      { key: 'sales.pos.use', label: 'Vender en el POS' },
    ],
  },
  { module: 'crm', label: 'CRM', permissions: [{ key: 'crm.customers.view', label: 'Ver clientes' }] },
];
const role = (over: Partial<RoleItem> = {}): RoleItem => ({ id: 'r1', key: 'seller', name: 'Vendedor', description: null, isSystem: false, userCount: 2, permissions: ['sales.pos.use'], ...over });

describe('RolesPage (HU-CFG-02)', () => {
  async function open(roles: RoleItem[], granted: readonly string[] = SETTINGS_ADMIN) {
    TestBed.configureTestingModule({ providers: settingsProviders(granted) });
    const fixture = TestBed.createComponent(RolesPage);
    fixture.detectChanges();
    httpOf().expectOne('/api/v1/settings/roles').flush(roles);
    httpOf().expectOne('/api/v1/settings/permissions').flush(GROUPS);
    fixture.detectChanges();
    return fixture;
  }
  const el = (fixture: Awaited<ReturnType<typeof open>>) => fixture.nativeElement as HTMLElement;
  const click = (selector: string, root: ParentNode) => (root.querySelector(selector) as HTMLButtonElement).click();
  afterEach(() => httpOf().verify());

  it('lists the roles with how many people use each and whether it belongs to the system', async () => {
    const fixture = await open([role(), role({ id: 'r2', key: 'admin', name: 'Administrador', isSystem: true, userCount: 1 })]);
    const content = text(el(fixture));
    expect(content).toContain('Vendedor');
    expect(content).toContain('Del sistema');
    expect(content).toContain('Personalizado');
  });

  it('opens the matrix of a role by module and warns about unsaved changes', async () => {
    const fixture = await open([role()]);
    chooseRowItem(el(fixture), 'Acciones del rol Vendedor', 'role-open-seller', () => fixture.detectChanges());
    fixture.detectChanges();
    expect(text(el(fixture))).toContain('Ventas y POS (1/2)');
    expect(el(fixture).querySelector('[data-testid="matrix-bar"]')).toBeNull();
    const page = fixture.componentInstance as unknown as { toggle(key: string, on: boolean): void };
    page.toggle('sales.quotes.manage', true);
    fixture.detectChanges();
    expect(el(fixture).querySelector('[data-testid="matrix-bar"]')).not.toBeNull();
    expect(text(el(fixture))).toContain('Tienes cambios sin guardar.');
    click('[data-testid="matrix-discard"]', el(fixture));
    fixture.detectChanges();
    expect(el(fixture).querySelector('[data-testid="matrix-bar"]')).toBeNull();
  });

  it('checks a whole module at once and saves the set of permissions', async () => {
    const fixture = await open([role()]);
    chooseRowItem(el(fixture), 'Acciones del rol Vendedor', 'role-open-seller', () => fixture.detectChanges());
    const page = fixture.componentInstance as unknown as { toggleModule(group: PermissionGroup, on: boolean): void };
    page.toggleModule(GROUPS[1], true);
    fixture.detectChanges();
    click('[data-testid="matrix-save"]', el(fixture));
    const request = httpOf().expectOne('/api/v1/settings/roles/r1/permissions');
    expect(request.request.method).toBe('PUT');
    expect([...request.request.body.permissions].sort()).toEqual(['crm.customers.view', 'sales.pos.use']);
    request.flush(role());
    httpOf().expectOne('/api/v1/settings/roles').flush([role({ permissions: ['crm.customers.view', 'sales.pos.use'] })]);
  });

  it('duplicates a role starting with the permissions of the original', async () => {
    const fixture = await open([role()]);
    chooseRowItem(el(fixture), 'Acciones del rol Vendedor', 'role-duplicate-seller', () => fixture.detectChanges());
    fixture.detectChanges();
    expect((document.querySelector('[data-testid="role-name"]') as HTMLInputElement).value).toBe('Vendedor (copia)');
    click('[data-testid="role-save"]', document);
    const request = httpOf().expectOne('/api/v1/settings/roles');
    expect(request.request.method).toBe('POST');
    expect(request.request.body).toEqual({ name: 'Vendedor (copia)', description: null, copyFromRoleId: 'r1' });
    request.flush(role({ id: 'r3', name: 'Vendedor (copia)' }));
    httpOf().expectOne('/api/v1/settings/roles').flush([role(), role({ id: 'r3', key: 'copy', name: 'Vendedor (copia)' })]);
  });

  it('says in Spanish that a role with users cannot be deleted', async () => {
    const fixture = await open([role()]);
    chooseRowItem(el(fixture), 'Acciones del rol Vendedor', 'role-delete-seller', () => fixture.detectChanges());
    fixture.detectChanges();
    click('[data-testid="role-delete-confirm"]', document);
    const request = httpOf().expectOne('/api/v1/settings/roles/r1');
    expect(request.request.method).toBe('DELETE');
    request.flush({ code: 'ROLE_IN_USE', message: 'x' }, { status: 409, statusText: 'Conflict' });
    fixture.detectChanges();
    expect(text(document.body)).toContain('No se puede eliminar: hay usuarios con este rol.');
  });

  it('does not offer to rename or delete a system role', async () => {
    const fixture = await open([role({ isSystem: true })]);
    expect(openRowMenu(el(fixture), 'Acciones del rol Vendedor', () => fixture.detectChanges())).toEqual(['role-open-seller', 'role-duplicate-seller']);
  });
});
