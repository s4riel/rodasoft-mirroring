/** Integration test of users, invitations and roles (HU-CFG-02) against the real Postgres. */
import { SecretsService, sha256 } from '../../../common/security/secrets.service';
import { codeOf, createSettingsFixture, SECRETS_KEY } from '../settings.int-fixture';

const fx = createSettingsFixture('cfgu');
const { state } = fx;
const as = (caller = state.admin) => fx.settings(caller);
const invite = (email: string, over: Partial<{ roleId: string; allBranches: boolean; branchIds: string[]; name: string }> = {}) =>
  as().users.invite({ email, name: over.name ?? 'Nueva Persona', roleId: over.roleId ?? state.viewerRoleId, allBranches: over.allBranches ?? true, branchIds: over.branchIds ?? [] });

/** The token of the invitation e-mail the outbox holds for an address. */
async function tokenFor(email: string): Promise<string> {
  const events = await state.base.outboxEvent.findMany({ where: { companyId: state.companyId, type: 'auth.invitation' }, orderBy: { id: 'desc' } });
  const event = events.find((e) => (e.payload as { email: string }).email === email);
  const sealed = (event?.payload as { sealedToken: string }).sealedToken;
  return new SecretsService({ get: () => SECRETS_KEY } as never).decrypt(sealed).toString('utf8');
}

describe('Users and roles (integration, real Postgres)', () => {
  beforeAll(() => fx.setup(), 60_000);
  afterAll(() => fx.teardown(), 60_000);
  beforeEach(() => fx.useCompany(state.companyId));
  afterEach(() => fx.clean(), 30_000);

  describe('invitations', () => {
    it('invites a user: an INVITED membership, an expiring link in the outbox, audited', async () => {
      const item = await invite(`new-${state.run}@test.local`, { allBranches: false, branchIds: [state.annexId] });
      expect(item).toMatchObject({ status: 'INVITED', roleName: 'Consulta', allBranches: false, branches: [{ id: state.annexId, name: 'Sucursal Norte' }], invitationExpired: false });
      const event = await state.base.outboxEvent.findFirstOrThrow({ where: { companyId: state.companyId, type: 'auth.invitation' } });
      expect(event.payload).toMatchObject({ email: `new-${state.run}@test.local`, role: 'Consulta', ttlHours: 72 });
      const ttl = new Date((event.payload as { expiresAt: string }).expiresAt).getTime() - Date.now();
      expect(ttl).toBeGreaterThan(71 * 3_600_000);
      expect(ttl).toBeLessThanOrEqual(72 * 3_600_000);
      const audit = await state.base.auditLog.findFirstOrThrow({ where: { companyId: state.companyId, action: 'settings.user.invite' } });
      expect(audit.after).toMatchObject({ role: 'Consulta', allBranches: false });
      // only the hash of the token is stored
      const token = await tokenFor(`new-${state.run}@test.local`);
      expect(await state.base.invitation.count({ where: { tokenHash: sha256(token) } })).toBe(1);
      // and the outbox row, which stays in the database, never holds the token in clear nor a ready link
      const stored = JSON.stringify(event.payload);
      expect(stored).not.toContain(token);
      expect(event.payload).not.toHaveProperty('url');
      expect(event.payload).toMatchObject({ acceptUrl: expect.stringContaining('/accept-invitation') as unknown });
    });

    it('takes the validity from settings.invitationTtlHours', async () => {
      await as().parameters.update({ values: { 'settings.invitationTtlHours': 24 } });
      await invite(`ttl-${state.run}@test.local`);
      const event = await state.base.outboxEvent.findFirstOrThrow({ where: { companyId: state.companyId, type: 'auth.invitation' } });
      expect(event.payload).toMatchObject({ ttlHours: 24 });
    });

    it('refuses an e-mail that already belongs to the company, a missing scope and an unknown role', async () => {
      const admin = await state.base.user.findUniqueOrThrow({ where: { id: state.admin.userId } });
      expect(await codeOf(invite(admin.email))).toBe('USER_ALREADY_MEMBER');
      expect(await codeOf(invite(`a-${state.run}@test.local`, { allBranches: false, branchIds: [] }))).toBe('BRANCH_REQUIRED');
      expect(await codeOf(invite(`b-${state.run}@test.local`, { roleId: '00000000-0000-0000-0000-000000000000' }))).toBe('ROLE_NOT_FOUND');
      expect(await codeOf(invite(`c-${state.run}@test.local`, { allBranches: false, branchIds: ['00000000-0000-0000-0000-000000000000'] }))).toBe('BRANCH_NOT_FOUND');
    });

    it('accepting sets the password and activates the membership; the link works once', async () => {
      const email = `acc-${state.run}@test.local`;
      await invite(email);
      const token = await tokenFor(email);
      expect(await as().invitations.lookup(token)).toMatchObject({ email, needsPassword: true, companyName: expect.stringContaining('Trade') });
      expect(await codeOf(as().invitations.accept(token, undefined))).toBe('PASSWORD_REQUIRED');
      await as().invitations.accept(token, 'Clave12345');
      const user = await state.base.user.findUniqueOrThrow({ where: { email } });
      expect(user.passwordHash).toMatch(/^\$argon2/);
      const [row] = await as().users.list({ q: email });
      expect(row?.status).toBe('ACTIVE');
      expect(await codeOf(as().invitations.accept(token, 'Clave12345'))).toBe('INVITATION_INVALID');
      expect(await codeOf(as().invitations.lookup(token))).toBe('INVITATION_INVALID');
    });

    it('a link that expired, was replaced by a resend, or never existed is refused', async () => {
      const email = `exp-${state.run}@test.local`;
      const item = await invite(email);
      const first = await tokenFor(email);
      await state.base.invitation.updateMany({ where: { tokenHash: sha256(first) }, data: { expiresAt: new Date(Date.now() - 1000) } });
      expect(await codeOf(as().invitations.accept(first, 'Clave12345'))).toBe('INVITATION_INVALID');
      expect((await as().users.list({ q: email }))[0]?.invitationExpired).toBe(true);
      const resent = await as().users.resend(item.membershipId);
      expect(resent.invitationExpired).toBe(false);
      const second = await tokenFor(email);
      expect(second).not.toBe(first);
      expect(await codeOf(as().invitations.lookup('nope'))).toBe('INVITATION_INVALID');
      await as().invitations.accept(second, 'Clave12345');
      expect(await codeOf(as().users.resend(item.membershipId))).toBe('NOT_INVITED');
    });

    it('a person who already has a password (another company) accepts without choosing one', async () => {
      const existing = await fx.newUser('multi', 'hash-of-another-company');
      const item = await invite(existing.email);
      const token = await tokenFor(existing.email);
      expect(await as().invitations.lookup(token)).toMatchObject({ needsPassword: false });
      await as().invitations.accept(token, undefined);
      expect((await as().users.list({ q: existing.email }))[0]?.membershipId).toBe(item.membershipId);
      expect((await state.base.user.findUniqueOrThrow({ where: { id: existing.id } })).passwordHash).toBe('hash-of-another-company');
    });
  });

  describe('user actions', () => {
    it('lists with the filters of the screen', async () => {
      await invite(`l1-${state.run}@test.local`, { allBranches: false, branchIds: [state.annexId] });
      expect((await as().users.list({ status: 'INVITED' })).map((u) => u.email)).toEqual([`l1-${state.run}@test.local`]);
      expect((await as().users.list({ roleId: state.managerRoleId })).map((u) => u.roleName)).toEqual(['Encargado']);
      // branch Norte: everyone with all branches plus the one scoped to it
      expect((await as().users.list({ branchId: state.annexId })).length).toBe(3);
      expect((await as().users.list({ q: 'manager' })).length).toBe(1);
      expect((await as().users.list()).find((u) => u.membershipId === state.admin.membershipId)?.isSelf).toBe(true);
    });

    it('changes role and scope and audits the change', async () => {
      const member = await fx.newMember('edit', state.viewerRoleId);
      const saved = await as().users.update(member.membershipId, { roleId: state.managerRoleId, allBranches: false, branchIds: [state.headOfficeId, state.annexId] });
      expect(saved).toMatchObject({ roleName: 'Encargado', allBranches: false });
      expect(saved.branches.map((b) => b.name)).toEqual(['Casa matriz', 'Sucursal Norte']);
      const back = await as().users.update(member.membershipId, { allBranches: true });
      expect(back.branches).toEqual([]);
      expect(await codeOf(as().users.update(member.membershipId, { allBranches: false, branchIds: [] }))).toBe('BRANCH_REQUIRED');
      const audit = await state.base.auditLog.findFirstOrThrow({ where: { companyId: state.companyId, action: 'settings.user.update' }, orderBy: { id: 'asc' } });
      expect(audit.before).toMatchObject({ roleId: state.viewerRoleId });
      expect(audit.after).toMatchObject({ roleId: state.managerRoleId });
    });

    it('you cannot deactivate yourself', async () => {
      expect(await codeOf(as(state.admin).users.deactivate(state.admin.membershipId))).toBe('CANNOT_DEACTIVATE_SELF');
    });

    it('the company keeps an administrator: the last one cannot be deactivated or demoted', async () => {
      // the manager manages users but is not an administrator: only `admin` holds users.manage + roles.manage
      expect(await codeOf(as(state.manager).users.deactivate(state.admin.membershipId))).toBe('LAST_ADMIN');
      // taking the role away from the only administrator is refused, by the manager (no permission) and by an administrator (last one)
      expect(await codeOf(as(state.manager).users.update(state.admin.membershipId, { roleId: state.viewerRoleId }))).toBe('NO_PERMISSION');
      expect(await codeOf(as(state.admin).users.update(state.admin.membershipId, { roleId: state.viewerRoleId }))).toBe('LAST_ADMIN');
      expect((await state.base.membership.findUniqueOrThrow({ where: { id: state.admin.membershipId } })).status).toBe('ACTIVE');
      expect((await state.base.membership.findUniqueOrThrow({ where: { id: state.admin.membershipId } })).roleId).toBe(state.adminRoleId);
    });

    it('two administrators deactivating each other at once never leave the company without one', async () => {
      const second = await fx.newMember('admin-race', state.adminRoleId);
      const results = await Promise.allSettled([as(state.admin).users.deactivate(second.membershipId), as(second).users.deactivate(state.admin.membershipId)]);
      expect(results.filter((r) => r.status === 'fulfilled').length).toBe(1);
      expect(await state.base.membership.count({ where: { companyId: state.companyId, status: 'ACTIVE', role: { key: 'admin' } } })).toBe(1);
    });

    it('reactivating an invited person does not skip the invitation', async () => {
      const item = await as().users.invite({ email: `inv-${state.run}@test.local`, name: 'Invitado', roleId: state.viewerRoleId, allBranches: true, branchIds: [] });
      const result = await as().users.reactivate(item.membershipId);
      expect(result.status).toBe('INVITED');
    });

    it('settings.users.manage alone cannot give the administrator role, nor take it away (it also needs settings.roles.manage)', async () => {
      const member = await fx.newMember('grant', state.viewerRoleId);
      const second = await fx.newMember('admin-grant', state.adminRoleId);
      // the manager manages users but not roles
      expect(await codeOf(as(state.manager).users.invite({ email: `adm-${state.run}@test.local`, name: 'Otra', roleId: state.adminRoleId, allBranches: true, branchIds: [] }))).toBe('NO_PERMISSION');
      expect(await codeOf(as(state.manager).users.update(member.membershipId, { roleId: state.adminRoleId }))).toBe('NO_PERMISSION');
      expect(await codeOf(as(state.manager).users.update(second.membershipId, { roleId: state.viewerRoleId }))).toBe('NO_PERMISSION');
      expect(await state.base.membership.count({ where: { id: second.membershipId, roleId: state.adminRoleId } })).toBe(1);
      // an administrator holds both, so they can; any other role change stays with the manager
      expect((await as(state.admin).users.update(member.membershipId, { roleId: state.adminRoleId })).roleName).toBe('Administrador');
      expect((await as(state.manager).users.update(member.membershipId, { allBranches: true })).roleName).toBe('Administrador');
      expect((await as(state.manager).users.invite({ email: `ok-${state.run}@test.local`, name: 'Consulta', roleId: state.viewerRoleId, allBranches: true, branchIds: [] })).status).toBe('INVITED');
    });

    it('two invitations to the same e-mail at once end in one invitation and USER_ALREADY_MEMBER', async () => {
      const email = `race-${state.run}@test.local`;
      const results = await Promise.allSettled([invite(email), invite(email)]);
      expect(results.filter((r) => r.status === 'fulfilled').length).toBe(1);
      const refused = results.find((r) => r.status === 'rejected') as PromiseRejectedResult;
      expect((refused.reason as { getResponse(): { code: string } }).getResponse().code).toBe('USER_ALREADY_MEMBER');
    });

    it('with a second administrator the first can be deactivated, and reactivated', async () => {
      const second = await fx.newMember('admin2', state.adminRoleId);
      const off = await as(state.manager).users.deactivate(state.admin.membershipId);
      expect(off.status).toBe('INACTIVE');
      expect(await codeOf(as(state.manager).users.deactivate(second.membershipId))).toBe('LAST_ADMIN');
      expect((await as(state.manager).users.reactivate(state.admin.membershipId)).status).toBe('ACTIVE');
      expect((await state.base.auditLog.count({ where: { companyId: state.companyId, action: { in: ['settings.user.deactivate', 'settings.user.reactivate'] } } }))).toBe(2);
    });

    it('deactivating an invited user cancels the link; reactivating one who never signed in sends a new one', async () => {
      const email = `inv-${state.run}@test.local`;
      const item = await invite(email);
      const token = await tokenFor(email);
      expect((await as().users.deactivate(item.membershipId)).status).toBe('INACTIVE');
      expect(await codeOf(as().invitations.accept(token, 'Clave12345'))).toBe('INVITATION_INVALID');
      expect((await as().users.reactivate(item.membershipId)).status).toBe('INVITED');
      expect(await tokenFor(email)).not.toBe(token);
    });
  });

  describe('roles', () => {
    it('lists the roles with their user count and the catalog by module in Spanish', async () => {
      const roles = await as().roles.list();
      expect(roles.find((r) => r.key === 'admin')).toMatchObject({ isSystem: true, userCount: 1, name: 'Administrador' });
      const catalog = as().roles.catalog();
      expect(catalog.find((g) => g.module === 'inventory')?.label).toBe('Inventario');
      expect(catalog.flatMap((g) => g.permissions).length).toBeGreaterThan(80);
    });

    it('creates, duplicates, renames and sets the permissions of a role', async () => {
      const created = await as().roles.create({ name: 'Supervisor de caja', description: 'Turnos' });
      expect(created).toMatchObject({ key: 'custom-supervisor-de-caja', isSystem: false, userCount: 0, permissions: [] });
      const copy = await as().roles.create({ name: 'Otro Consulta', copyFromRoleId: state.viewerRoleId });
      expect(copy.permissions).toEqual(['settings.company.view']);
      await as().roles.update(created.id, { name: 'Supervisor' });
      const saved = await as().roles.setPermissions(created.id, ['sales.pos.use', 'sales.cash-register.open', 'sales.pos.use']);
      expect(saved.permissions).toEqual(['sales.cash-register.open', 'sales.pos.use']);
      const audit = await state.base.auditLog.findFirstOrThrow({ where: { companyId: state.companyId, action: 'settings.role.permissions' } });
      expect(audit.after).toMatchObject({ added: ['sales.cash-register.open', 'sales.pos.use'], removed: [] });
      expect(await codeOf(as().roles.create({ name: 'supervisor' }))).toBe('ROLE_NAME_TAKEN');
      expect(await codeOf(as().roles.setPermissions(created.id, ['nope.nothing']))).toBe('PERMISSION_UNKNOWN');
    });

    it('a system role cannot be deleted, and neither can a role that has users', async () => {
      expect(await codeOf(as().roles.remove(state.viewerRoleId))).toBe('SYSTEM_ROLE_DELETE');
      const custom = await as().roles.create({ name: 'Con gente' });
      await fx.newMember('holder', custom.id);
      expect(await codeOf(as().roles.remove(custom.id))).toBe('ROLE_IN_USE');
      const empty = await as().roles.create({ name: 'Vacío' });
      await as().roles.remove(empty.id);
      expect((await as().roles.list()).some((r) => r.id === empty.id)).toBe(false);
    });

    it('two roles created with the same name at once end in one role and ROLE_NAME_TAKEN', async () => {
      const results = await Promise.allSettled([as().roles.create({ name: 'Carrera' }), as().roles.create({ name: 'Carrera' })]);
      expect(results.filter((r) => r.status === 'fulfilled').length).toBe(1);
      const refused = results.find((r) => r.status === 'rejected') as PromiseRejectedResult;
      expect((refused.reason as { getResponse(): { code: string } }).getResponse().code).toBe('ROLE_NAME_TAKEN');
    });

    it('a foreign-key violation while deleting (someone was given the role meanwhile) is ROLE_IN_USE, not a 500', async () => {
      const empty = await as().roles.create({ name: 'Efímero' });
      const spy = jest.spyOn(fx.prisma.tenant, '$transaction').mockRejectedValueOnce(Object.assign(new Error('fk'), { code: 'P2003' }));
      expect(await codeOf(as().roles.remove(empty.id))).toBe('ROLE_IN_USE');
      spy.mockRestore();
      await as().roles.remove(empty.id);
    });

    it('taking the administrator permissions from the only administrator role is refused', async () => {
      expect(await codeOf(as().roles.setPermissions(state.adminRoleId, ['settings.company.view']))).toBe('LAST_ADMIN');
      const role = await state.base.role.findUniqueOrThrow({ where: { id: state.adminRoleId }, include: { permissions: true } });
      expect(role.permissions.length).toBe(4);
    });
  });
});
