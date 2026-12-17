/** Google registration and approval (HU-BC-14), against the real Postgres. */
import { AuditService } from '../../../common/audit/audit.service';
import { AuthService } from '../../auth/auth.service';
import type { GoogleUser } from '../../auth/google.strategy';
import { codeOf, createSettingsFixture } from '../settings.int-fixture';

const fx = createSettingsFixture('cfgg');
const { state } = fx;

function authService(config: Record<string, unknown> = {}) {
  const cls = { get: () => null } as never;
  const companies = { idBySlug: async () => state.companyId } as never;
  return new AuthService(fx.prisma, {} as never, companies, new AuditService(fx.prisma, cls), { get: (key: string) => config[key] } as never, {} as never);
}

const google = (email: string, over: Partial<GoogleUser> = {}): GoogleUser => ({ sub: `g-${email}`, email, emailVerified: true, name: 'Persona', avatarUrl: 'https://img.test/a.png', hd: null, ...over });

describe('Google sign-in (integration, real Postgres)', () => {
  beforeAll(() => fx.setup(), 60_000);
  afterAll(() => fx.teardown(), 60_000);
  beforeEach(() => fx.useCompany(state.companyId));
  afterEach(async () => {
    await fx.clean();
    await state.base.user.deleteMany({ where: { email: { contains: `-${state.run}@g.test` } } });
  }, 30_000);

  it('a new Google e-mail creates the user and a PENDING membership, and retrying makes no duplicate', async () => {
    const email = `stranger-${state.run}@g.test`;
    expect(await codeOf(authService().loginGoogle('any', google(email)))).toBe('ACCESS_PENDING');
    expect(await codeOf(authService().loginGoogle('any', google(email)))).toBe('ACCESS_PENDING');
    const user = await state.base.user.findUniqueOrThrow({ where: { email } });
    expect(user).toMatchObject({ name: 'Persona', avatarUrl: 'https://img.test/a.png', googleSub: `g-${email}` });
    const memberships = await state.base.membership.findMany({ where: { userId: user.id } });
    expect(memberships).toHaveLength(1);
    expect(memberships[0]).toMatchObject({ status: 'PENDING', roleId: null });
    expect(memberships[0]?.requestedAt).not.toBeNull();
    expect(await state.base.auditLog.count({ where: { companyId: state.companyId, action: 'auth.access.request', userId: user.id } })).toBe(1);
  });

  it('an unverified Google e-mail creates nothing', async () => {
    const email = `unverified-${state.run}@g.test`;
    expect(await codeOf(authService().loginGoogle('any', google(email, { emailVerified: false })))).toBe('NO_ACCESS');
    expect(await state.base.user.count({ where: { email } })).toBe(0);
  });

  it('a person of another company asks here with the same user', async () => {
    const elsewhere = await fx.newUser('elsewhere');
    expect(await codeOf(authService().loginGoogle('any', google(elsewhere.email, { sub: 'g-elsewhere' })))).toBe('ACCESS_PENDING');
    expect(await state.base.membership.count({ where: { userId: elsewhere.id, companyId: state.companyId, status: 'PENDING' } })).toBe(1);
  });

  it('the hosted-domain filter still applies', async () => {
    const email = `hd-${state.run}@g.test`;
    expect(await codeOf(authService({ GOOGLE_ALLOWED_HD: 'rodalaser.com.bo' }).loginGoogle('any', google(email, { hd: 'other.com' })))).toBe('NO_ACCESS');
  });

  it('refuses new requests beyond auth.pendingRequestsMax', async () => {
    await fx.settings().parameters.update({ values: { 'auth.pendingRequestsMax': 1 } });
    expect(await codeOf(authService().loginGoogle('any', google(`one-${state.run}@g.test`)))).toBe('ACCESS_PENDING');
    expect(await codeOf(authService().loginGoogle('any', google(`two-${state.run}@g.test`)))).toBe('TOO_MANY_PENDING_REQUESTS');
    // the one already waiting is not refused
    expect(await codeOf(authService().loginGoogle('any', google(`one-${state.run}@g.test`)))).toBe('ACCESS_PENDING');
    expect(await state.base.membership.count({ where: { companyId: state.companyId, status: 'PENDING' } })).toBe(1);
  });

  it('a deactivated user is refused as disabled, and an active one gets in', async () => {
    const member = await fx.newMember('active', state.viewerRoleId);
    expect(await authService().loginGoogle('any', google(member.email))).toMatchObject({ mid: member.membershipId });
    await fx.settings().users.deactivate(member.membershipId);
    expect(await codeOf(authService().loginGoogle('any', google(member.email)))).toBe('ACCOUNT_DISABLED');
  });

  it('the first successful sign-in links Google to a seeded person (the bootstrap administrator)', async () => {
    const member = await fx.newMember('seeded', state.viewerRoleId);
    await authService().loginGoogle('any', google(member.email));
    const user = await state.base.user.findUniqueOrThrow({ where: { id: member.userId } });
    expect(user.googleSub).toBe(`g-${member.email}`);
    expect(user.avatarUrl).toBe('https://img.test/a.png');
  });

  it('an e-mail tied to another Google identity is never merged', async () => {
    const member = await fx.newMember('tied', state.viewerRoleId);
    await state.base.user.update({ where: { id: member.userId }, data: { googleSub: 'g-original' } });
    expect(await codeOf(authService().loginGoogle('any', google(member.email, { sub: 'g-intruder' })))).toBe('NO_ACCESS');
  });
});
