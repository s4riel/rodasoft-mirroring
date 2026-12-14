/**
 * Permission sync for databases that already hold real data (Railway staging and production): adds the permission keys
 * that are new in the catalog of `libs/domain` and grants them to the system roles that get them by default.
 *
 * Unlike the seed it never touches companies, branches, warehouses or settings, and it never removes a grant: a permission an
 * administrator took away from a system role in Settings › Roles y permisos stays removed. Only keys that did not exist
 * before this run are granted, so running it twice changes nothing. Everything happens in one transaction.
 */
import type { Prisma, PrismaClient } from '@prisma/client';
import { DEFAULT_ROLES, PERMISSIONS } from '@rodasoft/domain';

export interface PermissionSyncResult {
  /** Keys added to the catalog in this run. */
  addedKeys: string[];
  /** Grants created, per role key (summed over every company). */
  grants: Record<string, number>;
}

type RoleDefaults = Record<string, { permissions: readonly string[] }>;

export async function syncPermissions(
  prisma: PrismaClient,
  catalog: Record<string, string> = PERMISSIONS,
  roleDefaults: RoleDefaults = DEFAULT_ROLES,
): Promise<PermissionSyncResult> {
  const keys = Object.keys(catalog);
  const rowOf = (key: string) => ({ key, description: catalog[key] as string, module: key.split('.')[0] as string });

  return prisma.$transaction(
    async (tx: Prisma.TransactionClient) => {
      // few round trips on purpose: run from a PC against a remote database each query costs a network hop
      const existing = await tx.permission.findMany({ where: { key: { in: keys } }, select: { key: true, description: true, module: true } });
      const byKey = new Map(existing.map((p) => [p.key, p]));
      const addedKeys = keys.filter((key) => !byKey.has(key));

      // the catalog: new keys are created, existing ones get their current label and module only when it changed
      if (addedKeys.length > 0) await tx.permission.createMany({ data: addedKeys.map(rowOf), skipDuplicates: true });
      for (const key of keys) {
        const current = byKey.get(key);
        const wanted = rowOf(key);
        if (current && (current.description !== wanted.description || current.module !== wanted.module)) {
          await tx.permission.update({ where: { key }, data: { description: wanted.description, module: wanted.module } });
        }
      }

      const grants: Record<string, number> = {};
      if (addedKeys.length === 0) return { addedKeys, grants };

      const added = new Set(addedKeys);
      const defaults = Object.entries(roleDefaults)
        .map(([roleKey, def]) => [roleKey, def.permissions.filter((p) => added.has(p))] as const)
        .filter(([, toGrant]) => toGrant.length > 0);
      const roles = await tx.role.findMany({ where: { key: { in: defaults.map(([roleKey]) => roleKey) }, isSystem: true }, select: { id: true, key: true } });
      for (const [roleKey, toGrant] of defaults) {
        const ids = roles.filter((role) => role.key === roleKey).map((role) => role.id);
        if (ids.length === 0) continue;
        const { count } = await tx.rolePermission.createMany({
          data: ids.flatMap((roleId) => toGrant.map((permissionKey) => ({ roleId, permissionKey }))),
          skipDuplicates: true,
        });
        grants[roleKey] = count;
      }
      return { addedKeys, grants };
    },
    // a remote database (Railway) is far slower than the local one: the default 5 s closed the transaction halfway
    { maxWait: 15_000, timeout: 120_000 },
  );
}
