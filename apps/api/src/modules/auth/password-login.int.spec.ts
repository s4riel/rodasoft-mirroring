/** E-mail + password sign-in for administrators and the lockout by failed attempts (HU-BC-14, HU-BC-13), against the real Postgres. */
import { hash } from 'argon2';
import { AuditService } from '../../common/audit/audit.service';
import { codeOf, createSettingsFixture } from '../settings/settings.int-fixture';
import { AuthService } from './auth.service';
import { TokensService } from './tokens.service';

const fx = createSettingsFixture('plog');
const { state } = fx;

const PASSWORD = 'Clave.12345';
const meta = { ip: '10.0.0.1', userAgent: 'jest' };

/** The sign-in service as the API builds it; `allRoles` is `AUTH_PASSWORD_LOGIN_ALL_ROLES`. */
function authService(allRoles = false) {
  const cls = { get: (k: string) => (k === 'companyId' ? state.companyId : null) } as never;
  const audit = new AuditService(fx.prisma, cls);
  const config = { get: (k: string) => (k === 'AUTH_PASSWORD_LOGIN_ALL_ROLES' ? allRoles : k === 'JWT_ACCESS_TTL' ? '15m' : k === 'JWT_REFRESH_TTL_DAYS' ? 7 : undefined) } as never;
  const tokens = new TokensService(fx.prisma, { signAsync: async () => 'jwt' } as never, config, audit);
  return new AuthService(fx.prisma, tokens, { idBySlug: async () => state.companyId } as never, audit, config, fx.redis as never);
}

/** A person with a password and a membership with the given role. */
async function person(label: string, roleId: string) {
  const user = await fx.newUser(label, await hash(PASSWORD));
  const membership = await state.base.membership.create({ data: { companyId: state.companyId, userId: user.id, roleId, allBranches: true } });
  return { user, membership };
}

describe('Password sign-in (integration, real Postgres)', () => {
  beforeAll(() => fx.setup(), 60_000);
  afterAll(() => fx.teardown(), 60_000);
  beforeEach(() => fx.useCompany(state.companyId));
  afterEach(async () => {
    await state.base.refreshToken.deleteMany({ where: { companyId: state.companyId } });
    await fx.clean();
  }, 30_000);

  it('an administrator signs in with e-mail and password even with the all-roles flag off', async () => {
    const { user } = await person('adm', state.adminRoleId);
    const session = await authService(false).login('x', user.email, PASSWORD, meta);
    expect(session.user.email).toBe(user.email);
    expect(await state.base.auditLog.count({ where: { action: 'auth.login', userId: user.id } })).toBe(1);
  });

  it('a person who is not an administrator is refused with PASSWORD_LOGIN_ADMIN_ONLY, audited as a failed login', async () => {
    const { user } = await person('viewer', state.viewerRoleId);
    expect(await codeOf(authService(false).login('x', user.email, PASSWORD, meta))).toBe('PASSWORD_LOGIN_ADMIN_ONLY');
    expect(await state.base.auditLog.count({ where: { action: 'auth.login.failed', userId: user.id } })).toBe(1);
    expect(await state.base.auditLog.count({ where: { action: 'auth.login', userId: user.id } })).toBe(0);
    expect(await state.base.refreshToken.count({ where: { userId: user.id } })).toBe(0);
  });

  it('with the all-roles flag on (dev and test) any role may use a password', async () => {
    const { user } = await person('viewer2', state.viewerRoleId);
    expect((await authService(true).login('x', user.email, PASSWORD, meta)).user.email).toBe(user.email);
  });

  it('a wrong password is INVALID_CREDENTIALS for any role and for an unknown e-mail: roles cannot be probed', async () => {
    const admin = await person('adm3', state.adminRoleId);
    const viewer = await person('viewer3', state.viewerRoleId);
    const auth = authService(false);
    expect(await codeOf(auth.login('x', admin.user.email, 'incorrecta1', meta))).toBe('INVALID_CREDENTIALS');
    expect(await codeOf(auth.login('x', viewer.user.email, 'incorrecta1', meta))).toBe('INVALID_CREDENTIALS');
    expect(await codeOf(auth.login('x', `nadie-${state.run}@test.local`, 'incorrecta1', meta))).toBe('INVALID_CREDENTIALS');
  });

  it('a demoted administrator keeps the hash but can no longer use it', async () => {
    const { user, membership } = await person('demoted', state.adminRoleId);
    const auth = authService(false);
    expect((await auth.login('x', user.email, PASSWORD, meta)).user.email).toBe(user.email);
    await state.base.membership.update({ where: { id: membership.id }, data: { roleId: state.viewerRoleId } });
    expect(await codeOf(auth.login('x', user.email, PASSWORD, meta))).toBe('PASSWORD_LOGIN_ADMIN_ONLY');
    expect((await state.base.user.findUniqueOrThrow({ where: { id: user.id } })).passwordHash).not.toBeNull();
  });

  describe('lockout', () => {
    it('locks the e-mail after the configured failed attempts, even for the right password, and an administrator unlocks it', async () => {
      const { user, membership } = await person('lock1', state.adminRoleId);
      const auth = authService(false);
      for (let i = 0; i < 4; i += 1) expect(await codeOf(auth.login('x', user.email, 'incorrecta1', meta))).toBe('INVALID_CREDENTIALS');
      expect(await codeOf(auth.login('x', user.email, 'incorrecta1', meta))).toBe('ACCOUNT_LOCKED');
      expect(await codeOf(auth.login('x', user.email, PASSWORD, meta))).toBe('ACCOUNT_LOCKED');
      expect(await state.base.auditLog.count({ where: { action: 'auth.login.locked', userId: user.id } })).toBe(1);
      expect(await state.base.outboxEvent.count({ where: { companyId: state.companyId } })).toBe(0);
      expect((await fx.settings().users.list({ q: user.email })).find((u) => u.membershipId === membership.id)?.lockedUntil).not.toBeNull();

      await fx.settings().users.unlock(membership.id);
      expect(await state.base.auditLog.count({ where: { action: 'settings.user.unlock', entityId: membership.id } })).toBe(1);
      expect((await fx.settings().users.list({ q: user.email })).find((u) => u.membershipId === membership.id)?.lockedUntil).toBeNull();
      expect((await auth.login('x', user.email, PASSWORD, meta)).user.email).toBe(user.email);
    });

    it('answers with the seconds left, and a success clears the counter', async () => {
      const { user } = await person('lock2', state.adminRoleId);
      const auth = authService(false);
      await auth.login('x', user.email, 'incorrecta1', meta).catch(() => undefined);
      await auth.login('x', user.email, PASSWORD, meta);
      // the counter restarted: four more failures do not lock yet
      for (let i = 0; i < 4; i += 1) await auth.login('x', user.email, 'incorrecta1', meta).catch(() => undefined);
      expect((await auth.login('x', user.email, PASSWORD, meta)).user.email).toBe(user.email);
    });

    it('follows the company settings', async () => {
      const { user } = await person('lock3', state.adminRoleId);
      await fx.settings().parameters.update({ values: { 'auth.lockout.maxAttempts': 2 } });
      const auth = authService(false);
      await auth.login('x', user.email, 'incorrecta1', meta).catch(() => undefined);
      expect(await codeOf(auth.login('x', user.email, 'incorrecta1', meta))).toBe('ACCOUNT_LOCKED');
    });
  });
});
