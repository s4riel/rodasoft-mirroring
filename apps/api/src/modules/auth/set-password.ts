import type { PrismaClient } from '@prisma/client';
import { isStrongPassword, PASSWORD_MIN } from '@rodasoft/domain';
import { hash } from 'argon2';
import { isAdminRole } from '../settings/admin-guard';

export type SetPasswordResult = { ok: true; userId: string } | { ok: false; reason: 'WEAK_PASSWORD' | 'USER_NOT_FOUND' | 'NOT_AN_ADMINISTRATOR' };

/**
 * Sets the password of an administrator straight in the database (`pnpm auth:set-password <email>`): the recovery path when nobody else
 * can sign in with a password, since there is no e-mail reset (HU-BC-14). Only a person with an ACTIVE administrator membership qualifies.
 * Their open sessions close. The password is never logged.
 */
export async function setAdministratorPassword(prisma: PrismaClient, email: string, password: string): Promise<SetPasswordResult> {
  if (!isStrongPassword(password)) return { ok: false, reason: 'WEAK_PASSWORD' };
  const user = await prisma.user.findUnique({
    where: { email: email.trim().toLowerCase() },
    select: {
      id: true,
      memberships: { where: { status: 'ACTIVE' }, select: { companyId: true, role: { select: { permissions: { select: { permissionKey: true } } } } } },
    },
  });
  if (!user) return { ok: false, reason: 'USER_NOT_FOUND' };
  const admin = user.memberships.find((m) => m.role && isAdminRole(m.role.permissions.map((p) => p.permissionKey)));
  if (!admin) return { ok: false, reason: 'NOT_AN_ADMINISTRATOR' };
  await prisma.user.update({ where: { id: user.id }, data: { passwordHash: await hash(password) } });
  await prisma.refreshToken.updateMany({ where: { userId: user.id, revokedAt: null }, data: { revokedAt: new Date() } });
  await prisma.auditLog.create({ data: { action: 'auth.password.cli', companyId: admin.companyId, userId: user.id, entity: 'User', entityId: user.id } });
  return { ok: true, userId: user.id };
}

export const PASSWORD_HELP = `at least ${PASSWORD_MIN} characters, with letters and numbers`;
