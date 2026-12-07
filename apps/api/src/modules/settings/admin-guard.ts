import { ADMIN_PERMISSIONS } from '@rodasoft/domain';
import type { TenantTransaction } from '../../common/prisma/prisma.service';
import { settingsErrors } from './settings.errors';

/** Active memberships whose role can manage both users and roles. */
export function countAdmins(tx: TenantTransaction): Promise<number> {
  return tx.membership.count({
    where: { status: 'ACTIVE', role: { AND: ADMIN_PERMISSIONS.map((permissionKey) => ({ permissions: { some: { permissionKey } } })) } },
  });
}

/**
 * Runs a change that may take an administrator away (deactivating a user, changing a role, removing permissions from a role) and
 * refuses it, rolling the transaction back, when it would leave the company without one (`LAST_ADMIN`). A company that had no
 * administrator to begin with is not blocked.
 */
export async function keepAnAdmin<T>(tx: TenantTransaction, companyId: string, change: () => Promise<T>): Promise<T> {
  // two changes that each leave one administrator must not both commit: the company's changes wait for each other here
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`admins:${companyId}`}))`;
  const before = await countAdmins(tx);
  const result = await change();
  if (before > 0 && (await countAdmins(tx)) === 0) throw settingsErrors.lastAdmin();
  return result;
}

/** Whether a role (with its permission keys) holds the permissions that make an administrator. */
export const isAdminRole = (permissionKeys: readonly string[]): boolean => ADMIN_PERMISSIONS.every((key) => permissionKeys.includes(key));
