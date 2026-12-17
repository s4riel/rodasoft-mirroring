import type { PrismaClient } from '@prisma/client';
import { verify } from 'argon2';
import { setAdministratorPassword } from './set-password';

const ADMIN_ROLE = { permissions: [{ permissionKey: 'settings.users.manage' }, { permissionKey: 'settings.roles.manage' }] };
const VIEW_ROLE = { permissions: [{ permissionKey: 'settings.company.view' }] };

/** A prisma stand-in with one user; `calls` records what the script wrote. */
function fakePrisma(user: { id: string; memberships: { companyId: string; role: unknown }[] } | null) {
  const calls: { update?: { data: { passwordHash: string } }; revoked?: unknown; audit?: { data: { action: string } } } = {};
  const prisma = {
    user: {
      findUnique: async () => user,
      update: async (args: { data: { passwordHash: string } }) => {
        calls.update = args;
      },
    },
    refreshToken: {
      updateMany: async (args: unknown) => {
        calls.revoked = args;
      },
    },
    auditLog: {
      create: async (args: { data: { action: string } }) => {
        calls.audit = args;
      },
    },
  } as unknown as PrismaClient;
  return { prisma, calls };
}

describe('setAdministratorPassword (pnpm auth:set-password)', () => {
  it('hashes the password of an administrator, closes their sessions and audits it without the password', async () => {
    const { prisma, calls } = fakePrisma({ id: 'u1', memberships: [{ companyId: 'c1', role: ADMIN_ROLE }] });
    expect(await setAdministratorPassword(prisma, ' Admin@Empresa.com ', 'Clave.12345')).toEqual({ ok: true, userId: 'u1' });
    expect(calls.update?.data.passwordHash).not.toBe('Clave.12345');
    expect(await verify(calls.update?.data.passwordHash ?? '', 'Clave.12345')).toBe(true);
    expect(calls.revoked).toMatchObject({ where: { userId: 'u1', revokedAt: null } });
    expect(JSON.stringify(calls.audit)).not.toContain('Clave.12345');
    expect(calls.audit?.data.action).toBe('auth.password.cli');
  });

  it('refuses a weak password, an unknown e-mail and a person who is not an administrator, writing nothing', async () => {
    const admin = fakePrisma({ id: 'u1', memberships: [{ companyId: 'c1', role: ADMIN_ROLE }] });
    expect(await setAdministratorPassword(admin.prisma, 'a@b.com', 'corta1')).toEqual({ ok: false, reason: 'WEAK_PASSWORD' });
    const nobody = fakePrisma(null);
    expect(await setAdministratorPassword(nobody.prisma, 'a@b.com', 'Clave.12345')).toEqual({ ok: false, reason: 'USER_NOT_FOUND' });
    const viewer = fakePrisma({ id: 'u2', memberships: [{ companyId: 'c1', role: VIEW_ROLE }, { companyId: 'c2', role: null }] });
    expect(await setAdministratorPassword(viewer.prisma, 'a@b.com', 'Clave.12345')).toEqual({ ok: false, reason: 'NOT_AN_ADMINISTRATOR' });
    for (const { calls } of [admin, nobody, viewer]) expect(calls.update).toBeUndefined();
  });
});
