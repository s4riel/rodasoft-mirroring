/** "Mi cuenta" and active sessions (HU-BC-11, 12) against the real Postgres. */
import { PermissionsGuard } from '../access/permissions.guard';
import { MembershipService } from '../access/membership.service';
import { AuditService } from '../../common/audit/audit.service';
import { TokensService } from '../auth/tokens.service';
import type { JwtUser } from '../auth/jwt.strategy';
import { codeOf, createSettingsFixture } from '../settings/settings.int-fixture';
import { AccountService } from './account.service';
import { Reflector } from '@nestjs/core';
import type { ExecutionContext } from '@nestjs/common';
import { hash, verify } from 'argon2';

const fx = createSettingsFixture('acct');
const { state } = fx;

function build(caller: { userId: string }) {
  const cls = { get: (k: string) => (k === 'userId' ? caller.userId : k === 'companyId' ? state.companyId : null), set: () => undefined } as never;
  const audit = new AuditService(fx.prisma, cls);
  const config = { get: (k: string) => (k === 'JWT_ACCESS_TTL' ? '15m' : k === 'JWT_REFRESH_TTL_DAYS' ? 7 : undefined) } as never;
  const tokens = new TokensService(fx.prisma, { signAsync: async () => 'jwt' } as never, config, audit);
  return { tokens, account: new AccountService(fx.prisma, cls, audit, tokens) };
}

async function person(label: string, password: string | null, googleSub: string | null = null) {
  const user = await fx.newUser(label, password ? await hash(password) : null);
  if (googleSub) await state.base.user.update({ where: { id: user.id }, data: { googleSub } });
  const membership = await state.base.membership.create({ data: { companyId: state.companyId, userId: user.id, roleId: state.viewerRoleId, allBranches: true } });
  return { user, membership };
}

const device = (agent: string) => ({ ip: '10.0.0.1', userAgent: agent });
const CHROME = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36';
const FIREFOX = 'Mozilla/5.0 (X11; Linux x86_64; rv:127.0) Gecko/20100101 Firefox/127.0';

describe('Mi cuenta (integration, real Postgres)', () => {
  beforeAll(() => fx.setup(), 60_000);
  afterAll(() => fx.teardown(), 60_000);
  beforeEach(() => fx.useCompany(state.companyId));
  afterEach(async () => {
    await state.base.refreshToken.deleteMany({ where: { companyId: state.companyId } });
    await fx.clean();
  }, 30_000);

  it('shows the profile and changes only the name, audited', async () => {
    const { user, membership } = await person('profile', 'Clave.12345');
    const { account } = build({ userId: user.id });
    const me: JwtUser = { sub: user.id, cid: state.companyId, mid: membership.id };
    expect(await account.get(me)).toMatchObject({ email: user.email, role: { name: 'Consulta' }, allBranches: true });
    expect((await account.updateName(me, 'Nuevo Nombre')).name).toBe('Nuevo Nombre');
    expect((await state.base.user.findUniqueOrThrow({ where: { id: user.id } })).email).toBe(user.email);
    expect(await state.base.auditLog.count({ where: { action: 'account.update', userId: user.id } })).toBe(1);
  });

  describe('sessions', () => {
    it('lists one row per open session, marks the current one and closes the others', async () => {
      const { user, membership } = await person('sess', 'Clave.12345');
      const { account, tokens } = build({ userId: user.id });
      const jwt: JwtUser = { sub: user.id, cid: state.companyId, mid: membership.id };
      await tokens.issue(jwt, device(CHROME));
      await tokens.issue(jwt, device(FIREFOX));
      const families = await state.base.refreshToken.findMany({ where: { userId: user.id }, orderBy: { createdAt: 'asc' } });
      const chrome = families.find((f) => f.userAgent === CHROME)!.familyId;
      const firefox = families.find((f) => f.userAgent === FIREFOX)!.familyId;
      const me = { ...jwt, fid: chrome };
      const list = await account.sessions(me);
      expect(list).toHaveLength(2);
      expect(list.find((s) => s.id === chrome)).toMatchObject({ device: 'Chrome · Windows', current: true });
      expect(list.find((s) => s.id === firefox)).toMatchObject({ device: 'Firefox · Linux', current: false });
      expect(await codeOf(account.revokeSession(me, chrome))).toBe('CANNOT_REVOKE_CURRENT');
      expect(await codeOf(account.revokeSession(me, '00000000-0000-0000-0000-000000000000'))).toBe('SESSION_NOT_FOUND');
      await account.revokeSession(me, firefox);
      expect(await account.sessions(me)).toHaveLength(1);
      await tokens.issue(jwt, device(FIREFOX));
      await account.revokeOtherSessions(me);
      expect((await account.sessions(me)).map((s) => s.id)).toEqual([chrome]);
      expect(await state.base.auditLog.count({ where: { action: 'account.session.revoke', userId: user.id } })).toBe(2);
    });
  });

  describe('a deactivated user', () => {
    it('loses their sessions and their still-valid access token stops working', async () => {
      const { user, membership } = await person('off', 'Clave.12345');
      const { tokens } = build({ userId: user.id });
      const jwt: JwtUser = { sub: user.id, cid: state.companyId, mid: membership.id };
      await tokens.issue(jwt, device(CHROME));
      const access = new MembershipService(fx.prisma);
      const guard = new PermissionsGuard(new Reflector(), access);
      const ctx = { getHandler: () => () => undefined, getClass: () => class {}, switchToHttp: () => ({ getRequest: () => ({ user: jwt }) }) } as unknown as ExecutionContext;
      await expect(guard.canActivate(ctx)).resolves.toBe(true);

      await fx.settings().users.deactivate(membership.id);
      access.invalidate(membership.id);
      expect(await state.base.refreshToken.count({ where: { userId: user.id, revokedAt: null } })).toBe(0);
      expect(await codeOf(guard.canActivate(ctx))).toBe('ACCOUNT_DISABLED');
    });

    it('an administrator can also close the sessions of a user without deactivating them', async () => {
      const { user, membership } = await person('kick', 'Clave.12345');
      const { tokens } = build({ userId: user.id });
      await tokens.issue({ sub: user.id, cid: state.companyId, mid: membership.id }, device(CHROME));
      await fx.settings().users.revokeSessions(membership.id);
      expect(await state.base.refreshToken.count({ where: { userId: user.id, revokedAt: null } })).toBe(0);
      expect(await state.base.auditLog.count({ where: { action: 'settings.user.sessions.revoke', entityId: membership.id } })).toBe(1);
    });
  });

  describe('password', () => {
    const jwtOf = (user: { id: string }, membership: { id: string }): JwtUser => ({ sub: user.id, cid: state.companyId, mid: membership.id });

    it('changes it with the current one and closes the other sessions, keeping this one', async () => {
      const { user, membership } = await person('pw1', 'Clave.12345');
      await state.base.membership.update({ where: { id: membership.id }, data: { roleId: state.adminRoleId } });
      const { tokens, account } = build({ userId: user.id });
      const here = await tokens.issue(jwtOf(user, membership), device(CHROME));
      await tokens.issue(jwtOf(user, membership), device(FIREFOX));
      const me = { ...jwtOf(user, membership), fid: (await state.base.refreshToken.findFirstOrThrow({ where: { userId: user.id }, orderBy: { createdAt: 'asc' } })).familyId };
      expect(here.refreshToken).toBeTruthy();
      expect(await account.get(me)).toMatchObject({ hasPassword: true });
      await account.changePassword(me, 'Clave.12345', 'NuevaClave.678');
      const row = await state.base.user.findUniqueOrThrow({ where: { id: user.id } });
      expect(await verify(row.passwordHash ?? '', 'NuevaClave.678')).toBe(true);
      expect(await state.base.refreshToken.count({ where: { userId: user.id, revokedAt: null } })).toBe(1);
      expect(await state.base.auditLog.count({ where: { action: 'account.password.change', entityId: user.id } })).toBe(1);
    });

    it('needs the right current password', async () => {
      const { user, membership } = await person('pw2', 'Clave.12345');
      const { account } = build({ userId: user.id });
      expect(await codeOf(account.changePassword(jwtOf(user, membership), undefined, 'NuevaClave.678'))).toBe('INVALID_CURRENT_PASSWORD');
      expect(await codeOf(account.changePassword(jwtOf(user, membership), 'incorrecta1', 'NuevaClave.678'))).toBe('INVALID_CURRENT_PASSWORD');
    });

    it('a first password can only be set by an administrator', async () => {
      const viewer = await person('pw3', null);
      const admin = await person('pw4', null);
      await state.base.membership.update({ where: { id: admin.membership.id }, data: { roleId: state.adminRoleId } });
      expect(await codeOf(build({ userId: viewer.user.id }).account.changePassword(jwtOf(viewer.user, viewer.membership), undefined, 'NuevaClave.678'))).toBe('PASSWORD_LOGIN_ADMIN_ONLY');
      expect((await state.base.user.findUniqueOrThrow({ where: { id: viewer.user.id } })).passwordHash).toBeNull();
      await build({ userId: admin.user.id }).account.changePassword(jwtOf(admin.user, admin.membership), undefined, 'NuevaClave.678');
      expect((await state.base.user.findUniqueOrThrow({ where: { id: admin.user.id } })).passwordHash).not.toBeNull();
    });
  });
});
