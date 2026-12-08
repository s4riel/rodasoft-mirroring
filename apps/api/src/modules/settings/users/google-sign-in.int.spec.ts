/** Google sign-in only lets in the invited e-mails (HU-CFG-02, decision for HU-BC-02), against the real Postgres. */
import { AuditService } from '../../../common/audit/audit.service';
import { OutboxService } from '../../../common/outbox/outbox.service';
import { AuthService } from '../../auth/auth.service';
import type { GoogleUser } from '../../auth/google.strategy';
import { codeOf, createSettingsFixture } from '../settings.int-fixture';

const fx = createSettingsFixture('cfgg');
const { state } = fx;

function authService() {
  const cls = { get: () => null } as never;
  const companies = { idBySlug: async () => state.companyId } as never;
  const config = { get: () => undefined } as never;
  return new AuthService(fx.prisma, {} as never, companies, new AuditService(fx.prisma, cls), new OutboxService(fx.prisma, cls), config, {} as never);
}

const google = (email: string): GoogleUser => ({ sub: `g-${email}`, email, emailVerified: true, name: 'Persona', avatarUrl: 'https://img.test/a.png', hd: null });

describe('Google sign-in (integration, real Postgres)', () => {
  beforeAll(() => fx.setup(), 60_000);
  afterAll(() => fx.teardown(), 60_000);
  beforeEach(() => fx.useCompany(state.companyId));
  afterEach(() => fx.clean(), 30_000);

  it('an e-mail nobody invited is refused with NOT_INVITED', async () => {
    expect(await codeOf(authService().loginGoogle('any', google(`stranger-${state.run}@test.local`)))).toBe('NOT_INVITED');
  });

  it('a person who exists but has no membership in this company is refused with NOT_INVITED', async () => {
    const elsewhere = await fx.newUser('elsewhere');
    expect(await codeOf(authService().loginGoogle('any', google(elsewhere.email)))).toBe('NOT_INVITED');
    expect(await state.base.membership.count({ where: { userId: elsewhere.id } })).toBe(0);
  });

  it('an invited e-mail gets in, and signing in accepts the invitation', async () => {
    const email = `guest-${state.run}@test.local`;
    const item = await fx.settings().users.invite({ email, name: 'Invitada', roleId: state.viewerRoleId, allBranches: true, branchIds: [] });
    const session = await authService().loginGoogle('any', google(email));
    expect(session).toMatchObject({ cid: state.companyId, mid: item.membershipId });
    expect((await fx.settings().users.list({ q: email }))[0]?.status).toBe('ACTIVE');
    expect(await state.base.invitation.count({ where: { membershipId: item.membershipId, acceptedAt: { not: null } } })).toBe(1);
  });

  it('an invitation that expired does not let the person in', async () => {
    const email = `late-${state.run}@test.local`;
    const item = await fx.settings().users.invite({ email, name: 'Tarde', roleId: state.viewerRoleId, allBranches: true, branchIds: [] });
    await state.base.invitation.updateMany({ where: { membershipId: item.membershipId }, data: { expiresAt: new Date(Date.now() - 1000) } });
    expect(await codeOf(authService().loginGoogle('any', google(email)))).toBe('NOT_INVITED');
    // nothing was linked to the person: no Google account and no avatar
    const user = await state.base.user.findUniqueOrThrow({ where: { email } });
    expect(user.googleSub).toBeNull();
    expect(user.avatarUrl).toBeNull();
  });

  it('a deactivated user is refused as disabled, and an active one gets in', async () => {
    const member = await fx.newMember('active', state.viewerRoleId);
    expect(await authService().loginGoogle('any', google(member.email))).toMatchObject({ mid: member.membershipId });
    await fx.settings().users.deactivate(member.membershipId);
    expect(await codeOf(authService().loginGoogle('any', google(member.email)))).toBe('ACCOUNT_DISABLED');
  });
});
