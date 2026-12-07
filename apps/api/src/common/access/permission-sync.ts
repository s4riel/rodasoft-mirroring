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
  return prisma.$transaction(async (tx: Prisma.TransactionClient) => {
    const keys = Object.keys(catalog);
    const existing = new Set((await tx.permission.findMany({ where: { key: { in: keys } }, select: { key: true } })).map((p) => p.key));
    const addedKeys = keys.filter((key) => !existing.has(key));

    // the catalog: new keys are created, existing ones get their current label and module
    for (const key of keys) {
      const data = { description: catalog[key] as string, module: key.split('.')[0] as string };
      await tx.permission.upsert({ where: { key }, update: data, create: { key, ...data } });
    }

    const grants: Record<string, number> = {};
    if (addedKeys.length === 0) return { addedKeys, grants };

    const added = new Set(addedKeys);
    for (const [roleKey, def] of Object.entries(roleDefaults)) {
      const toGrant = def.permissions.filter((p) => added.has(p));
      if (toGrant.length === 0) continue;
      const roles = await tx.role.findMany({ where: { key: roleKey, isSystem: true }, select: { id: true } });
      if (roles.length === 0) continue;
      const { count } = await tx.rolePermission.createMany({
        data: roles.flatMap((role) => toGrant.map((permissionKey) => ({ roleId: role.id, permissionKey }))),
        skipDuplicates: true,
      });
      grants[roleKey] = count;
    }
    return { addedKeys, grants };
  });
}
