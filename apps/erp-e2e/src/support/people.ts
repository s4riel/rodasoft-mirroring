import { PrismaClient } from '@prisma/client';
import { hash } from 'argon2';

/** Throwaway people of the access specs: they sign in through the dev form, so the shared administrator session is never touched. */
export const prisma = new PrismaClient();
export const PASSWORD = 'Clave.E2E.2026';

export const emailOf = (prefix: string, run: string) => `${prefix}-${run}@rodalaser.test`;

/** Removes every throwaway person of a prefix (users, memberships, sessions, audit rows). */
export async function removePeople(prefix: string) {
  const users = await prisma.user.findMany({ where: { email: { startsWith: `${prefix}-`, endsWith: '@rodalaser.test' } }, select: { id: true } });
  const ids = users.map((u) => u.id);
  if (!ids.length) return;
  await prisma.refreshToken.deleteMany({ where: { userId: { in: ids } } });
  await prisma.auditLog.deleteMany({ where: { OR: [{ userId: { in: ids } }, { entity: 'Membership', entityId: { in: (await prisma.membership.findMany({ where: { userId: { in: ids } }, select: { id: true } })).map((m) => m.id) } }] } });
  await prisma.membershipBranch.deleteMany({ where: { membership: { userId: { in: ids } } } });
  await prisma.membership.deleteMany({ where: { userId: { in: ids } } });
  await prisma.user.deleteMany({ where: { id: { in: ids } } });
}

/** A person of the demo company with the "Cajero" role. */
export async function createPerson(email: string, name: string, opts: { password?: string | null } = {}) {
  const company = await prisma.company.findFirstOrThrow({ where: { slug: 'rodalaser' }, select: { id: true } });
  const role = await prisma.role.findFirstOrThrow({ where: { companyId: company.id, name: 'Cajero' }, select: { id: true } });
  const password = opts.password === undefined ? PASSWORD : opts.password;
  const user = await prisma.user.create({ data: { email, name, passwordHash: password ? await hash(password) : null } });
  const membership = await prisma.membership.create({
    data: { companyId: company.id, userId: user.id, roleId: role.id, allBranches: true, status: 'ACTIVE' },
  });
  return { user, membership, companyId: company.id };
}

/** A person who asked for access with Google: a PENDING membership without a role (HU-BC-14). */
export async function createAccessRequest(email: string, name: string) {
  const company = await prisma.company.findFirstOrThrow({ where: { slug: 'rodalaser' }, select: { id: true } });
  const user = await prisma.user.create({ data: { email, name } });
  const membership = await prisma.membership.create({
    data: { companyId: company.id, userId: user.id, roleId: null, status: 'PENDING', requestedAt: new Date() },
  });
  return { user, membership, companyId: company.id };
}
