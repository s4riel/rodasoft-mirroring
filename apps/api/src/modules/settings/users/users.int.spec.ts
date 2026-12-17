/** Integration test of users, access requests and roles (HU-CFG-02, HU-BC-14) against the real Postgres. */
import { AuditService } from '../../../common/audit/audit.service';
import { AuthService } from '../../auth/auth.service';
import type { GoogleUser } from '../../auth/google.strategy';
import { MembershipService } from '../../access/membership.service';
import { codeOf, createSettingsFixture } from '../settings.int-fixture';

const fx = createSettingsFixture('cfgu');
const { state } = fx;
const as = (caller = state.admin) => fx.settings(caller);

/** A person who asked for access: a user with a PENDING membership and no role. */
async function request(label: string) {
  const user = await fx.newUser(label);
  const membership = await state.base.membership.create({ data: { companyId: state.companyId, userId: user.id, roleId: null, status: 'PENDING', requestedAt: new Date() } });
  return { user, membershipId: membership.id };
}

const google = (email: string): GoogleUser => ({ sub: `g-${email}`, email, emailVerified: true, name: 'Persona', avatarUrl: null, hd: null });

describe('Users and roles (integration, real Postgres)', () => {
  beforeAll(() => fx.setup(), 60_000);
  afterAll(() => fx.teardown(), 60_000);
  beforeEach(() => fx.useCompany(state.companyId));
  afterEach(() => fx.clean(), 30_000);

  describe('access requests', () => {
    it('approving sets role and scope, audits it, and the person can then sign in', async () => {
      const { user, membershipId } = await request('ask');
      const approved = await as().users.approve(membershipId, { roleId: state.viewerRoleId, allBranches: false, branchIds: [state.annexId] });
      expect(approved).toMatchObject({ status: 'ACTIVE', roleName: 'Consulta', allBranches: false, branches: [{ id: state.annexId, name: 'Sucursal Norte' }] });
      const row = await state.base.membership.findUniqueOrThrow({ where: { id: membershipId } });
      expect(row).toMatchObject({ approvedBy: state.admin.userId });
      expect(row.approvedAt).not.toBeNull();
      expect(await state.base.auditLog.count({ where: { companyId: state.companyId, action: 'settings.user.approve', entityId: membershipId } })).toBe(1);
      const cls = { get: () => null } as never;
      const auth = new AuthService(fx.prisma, {} as never, { idBySlug: async () => state.companyId } as never, new AuditService(fx.prisma, cls), { get: () => undefined } as never, {} as never);
      expect(await auth.loginGoogle('any', google(user.email))).toMatchObject({ mid: membershipId });
    });

    it('needs a role and a scope, and only a pending request can be approved or rejected', async () => {
      const { membershipId } = await request('bad');
      expect(await codeOf(as().users.approve(membershipId, { roleId: '00000000-0000-0000-0000-000000000000', allBranches: true, branchIds: [] }))).toBe('ROLE_NOT_FOUND');
      expect(await codeOf(as().users.approve(membershipId, { roleId: state.viewerRoleId, allBranches: false, branchIds: [] }))).toBe('BRANCH_REQUIRED');
      await as().users.approve(membershipId, { roleId: state.viewerRoleId, allBranches: true, branchIds: [] });
      expect(await codeOf(as().users.approve(membershipId, { roleId: state.viewerRoleId, allBranches: true, branchIds: [] }))).toBe('NOT_PENDING');
      expect(await codeOf(as().users.reject(membershipId))).toBe('NOT_PENDING');
    });

    it('granting an administrator role needs settings.roles.manage', async () => {
      const { membershipId } = await request('adm');
      expect(await codeOf(as(state.manager).users.approve(membershipId, { roleId: state.adminRoleId, allBranches: true, branchIds: [] }))).toBe('NO_PERMISSION');
      expect((await as(state.manager).users.approve(membershipId, { roleId: state.viewerRoleId, allBranches: true, branchIds: [] })).status).toBe('ACTIVE');
    });

    it('without settings.roles.manage a role can only be given if its permissions are among the approver\'s own', async () => {
      const { membershipId } = await request('subset');
      const wider = await fx.newRole(state.companyId, `wide-${state.run}`, 'Más permisos', ['settings.company.view', 'inventory.products.view'], false);
      expect(await codeOf(as(state.manager).users.approve(membershipId, { roleId: wider, allBranches: true, branchIds: [] }))).toBe('NO_PERMISSION');
      // the administrator holds settings.roles.manage: any role
      expect((await as().users.approve(membershipId, { roleId: wider, allBranches: true, branchIds: [] })).status).toBe('ACTIVE');
    });

    it('two administrators approving or rejecting the same request at once: only one wins', async () => {
      const first = await request('race1');
      const settled = await Promise.allSettled([
        as().users.approve(first.membershipId, { roleId: state.viewerRoleId, allBranches: true, branchIds: [] }),
        as().users.reject(first.membershipId),
      ]);
      expect(settled.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      const lost = settled.find((r) => r.status === 'rejected') as PromiseRejectedResult;
      expect((lost.reason as { getResponse(): { code: string } }).getResponse().code).toBe('NOT_PENDING');
      const row = await state.base.membership.findUniqueOrThrow({ where: { id: first.membershipId } });
      // never a half state: ACTIVE with a role, or REJECTED without one
      expect(row.status === 'ACTIVE' ? row.roleId : row.status === 'REJECTED' ? null : 'broken').toBe(row.status === 'ACTIVE' ? state.viewerRoleId : null);
    });

    it('a disabled user cannot be approved', async () => {
      const { user, membershipId } = await request('off');
      await state.base.user.update({ where: { id: user.id }, data: { status: 'INACTIVE' } });
      expect(await codeOf(as().users.approve(membershipId, { roleId: state.viewerRoleId, allBranches: true, branchIds: [] }))).toBe('USER_DISABLED');
    });

    it('rejecting keeps the request as REJECTED; removing it lets the person ask again', async () => {
      const { user, membershipId } = await request('no');
      expect((await as().users.reject(membershipId)).status).toBe('REJECTED');
      expect(await state.base.auditLog.count({ where: { companyId: state.companyId, action: 'settings.user.reject' } })).toBe(1);
      const cls = { get: () => null } as never;
      const auth = new AuthService(fx.prisma, {} as never, { idBySlug: async () => state.companyId } as never, new AuditService(fx.prisma, cls), { get: () => undefined } as never, {} as never);
      expect(await codeOf(auth.loginGoogle('any', google(user.email)))).toBe('ACCESS_REJECTED');
      expect(await codeOf(as().users.removeRequest(state.admin.membershipId))).toBe('NOT_REJECTED');
      await as().users.removeRequest(membershipId);
      expect(await codeOf(auth.loginGoogle('any', google(user.email)))).toBe('ACCESS_PENDING');
      expect(await state.base.membership.count({ where: { userId: user.id, status: 'PENDING' } })).toBe(1);
    });

    it('counts the pending requests and lists them by status', async () => {
      await request('p1');
      const second = await request('p2');
      expect((await as().users.pendingCount()).count).toBe(2);
      await as().users.reject(second.membershipId);
      expect((await as().users.pendingCount()).count).toBe(1);
      expect((await as().users.list({ status: 'PENDING' })).map((u) => u.roleId)).toEqual([null]);
      expect((await as().users.list({ status: 'REJECTED' })).length).toBe(1);
    });

    it('a pending membership has no role to edit, and a null role gives no permissions', async () => {
      const { membershipId } = await request('norole');
      expect(await codeOf(as().users.update(membershipId, { roleId: state.viewerRoleId }))).toBe('REQUEST_NOT_APPROVED');
      expect(await codeOf(as().users.deactivate(membershipId))).toBe('REQUEST_NOT_APPROVED');
      expect([...(await new MembershipService(fx.prisma).permissions(membershipId))]).toEqual([]);
      // even an ACTIVE membership that lost its role (inconsistent data) has none
      await state.base.membership.update({ where: { id: membershipId }, data: { status: 'ACTIVE' } });
      expect([...(await new MembershipService(fx.prisma).permissions(membershipId))]).toEqual([]);
    });

    it('reactivate only brings back a deactivated user', async () => {
      const { membershipId } = await request('re');
      expect(await codeOf(as().users.reactivate(membershipId))).toBe('NOT_INACTIVE');
    });
  });

  describe('user actions', () => {
    it('lists with the filters of the screen', async () => {
      const member = await fx.newMember('l1', state.viewerRoleId);
      await as().users.update(member.membershipId, { allBranches: false, branchIds: [state.annexId] });
      expect((await as().users.list({ status: 'ACTIVE', q: 'l1' })).map((u) => u.email)).toEqual([member.email]);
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

    it('settings.users.manage alone cannot give the administrator role, nor take it away (it also needs settings.roles.manage)', async () => {
      const member = await fx.newMember('grant', state.viewerRoleId);
      const second = await fx.newMember('admin-grant', state.adminRoleId);
      // the manager manages users but not roles
      expect(await codeOf(as(state.manager).users.update(member.membershipId, { roleId: state.adminRoleId }))).toBe('NO_PERMISSION');
      expect(await codeOf(as(state.manager).users.update(second.membershipId, { roleId: state.viewerRoleId }))).toBe('NO_PERMISSION');
      expect(await state.base.membership.count({ where: { id: second.membershipId, roleId: state.adminRoleId } })).toBe(1);
      // an administrator holds both, so they can; any other role change stays with the manager
      expect((await as(state.admin).users.update(member.membershipId, { roleId: state.adminRoleId })).roleName).toBe('Administrador');
      expect((await as(state.manager).users.update(member.membershipId, { allBranches: true })).roleName).toBe('Administrador');
    });

    it('with a second administrator the first can be deactivated, and reactivated', async () => {
      const second = await fx.newMember('admin2', state.adminRoleId);
      const off = await as(state.manager).users.deactivate(state.admin.membershipId);
      expect(off.status).toBe('INACTIVE');
      expect(await codeOf(as(state.manager).users.deactivate(second.membershipId))).toBe('LAST_ADMIN');
      expect((await as(state.manager).users.reactivate(state.admin.membershipId)).status).toBe('ACTIVE');
      expect((await state.base.auditLog.count({ where: { companyId: state.companyId, action: { in: ['settings.user.deactivate', 'settings.user.reactivate'] } } }))).toBe(2);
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

  describe('administrator passwords', () => {
    it('sets a temporary password for another administrator: shown once, audited, sessions closed, and it signs in', async () => {
      const other = await fx.newMember('adm2', state.adminRoleId);
      await state.base.refreshToken.create({ data: { userId: other.userId, companyId: state.companyId, familyId: '00000000-0000-4000-8000-000000000001', tokenHash: `t-${state.run}`, expiresAt: new Date(Date.now() + 3_600_000) } });
      const { password } = await as().users.setTemporaryPassword(other.membershipId);
      expect(password).toHaveLength(16);
      expect(await state.base.refreshToken.count({ where: { userId: other.userId, revokedAt: null } })).toBe(0);
      expect(await state.base.auditLog.count({ where: { companyId: state.companyId, action: 'settings.user.password.set', entityId: other.membershipId } })).toBe(1);
      const audited = await state.base.auditLog.findMany({ where: { action: 'settings.user.password.set' } });
      expect(JSON.stringify(audited, (_key, value: unknown) => (typeof value === 'bigint' ? value.toString() : value))).not.toContain(password);
      const session = await as().auth.login('x', other.email, password, { ip: '10.0.0.1', userAgent: 'jest' });
      expect(session.user.email).toBe(other.email);
    });

    it('is refused for yourself, for someone who is not an administrator and without settings.roles.manage upstream', async () => {
      expect(await codeOf(as().users.setTemporaryPassword(state.admin.membershipId))).toBe('CANNOT_SET_OWN_PASSWORD');
      const viewer = await fx.newMember('v1', state.viewerRoleId);
      expect(await codeOf(as().users.setTemporaryPassword(viewer.membershipId))).toBe('TARGET_NOT_ADMIN');
      expect(await codeOf(as().users.setTemporaryPassword('00000000-0000-0000-0000-000000000000'))).toBe('USER_NOT_FOUND');
    });

    it('the list tells who is an administrator', async () => {
      const rows = await as().users.list({});
      expect(rows.find((r) => r.membershipId === state.admin.membershipId)?.isAdmin).toBe(true);
      expect(rows.find((r) => r.membershipId === state.manager.membershipId)?.isAdmin).toBe(false);
    });
  });
});
