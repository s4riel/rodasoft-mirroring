/**
 * Permission sync for databases that already hold real data (Railway staging and production): adds the permission keys
 * that are new in the catalog of `libs/domain` and grants them to the system roles that get them by default.
 *
 * Unlike the seed it never touches companies, branches, warehouses or settings, and it never removes a grant: a permission an
 * administrator took away from a system role in Settings › Roles y permisos stays removed. Only keys that did not exist
 * before this run are granted, so running it twice changes nothing. Everything happens in one transaction.
 *
 * The one case where a key is removed is a replacement (`PERMISSION_REPLACEMENTS`, e.g. `reports.view` split into one key per
 * area): every role that held the old key, system or custom, of any company, receives the new keys, and then the old key and
 * its grants are deleted.
 */
import type { Prisma, PrismaClient } from '@prisma/client';
import { DEFAULT_ROLES, PERMISSIONS, PERMISSION_REPLACEMENTS } from '@rodasoft/domain';

export interface PermissionSyncResult {
  /** Keys added to the catalog in this run. */
  addedKeys: string[];
  /** Grants created, per role key (summed over every company). */
  grants: Record<string, number>;
  /** Old keys that were replaced by finer ones and removed in this run. */
  replacedKeys: string[];
  /** Grants of replacement keys given to the roles that held an old key (custom roles included). */
  replacementGrants: number;
}

type RoleDefaults = Record<string, { permissions: readonly string[] }>;

export async function syncPermissions(
  prisma: PrismaClient,
  catalog: Record<string, string> = PERMISSIONS,
  roleDefaults: RoleDefaults = DEFAULT_ROLES,
  replacements: Readonly<Record<string, readonly string[]>> = PERMISSION_REPLACEMENTS,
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

      // replaced keys: whoever held the old key gets the new ones (an administrator's removal of the old key stays removed)
      const replacedKeys: string[] = [];
      let replacementGrants = 0;
      const oldKeys = Object.keys(replacements);
      const present = oldKeys.length === 0 ? [] : (await tx.permission.findMany({ where: { key: { in: oldKeys } }, select: { key: true } })).map((p) => p.key);
      for (const oldKey of present) {
        const holders = await tx.rolePermission.findMany({ where: { permissionKey: oldKey }, select: { roleId: true } });
        const wanted = replacements[oldKey] ?? [];
        if (holders.length > 0 && wanted.length > 0) {
          const { count } = await tx.rolePermission.createMany({
            data: holders.flatMap(({ roleId }) => wanted.map((permissionKey) => ({ roleId, permissionKey }))),
            skipDuplicates: true,
          });
          replacementGrants += count;
        }
        await tx.rolePermission.deleteMany({ where: { permissionKey: oldKey } });
        await tx.permission.delete({ where: { key: oldKey } });
        replacedKeys.push(oldKey);
      }

      if (addedKeys.length === 0) return { addedKeys, grants, replacedKeys, replacementGrants };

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
      return { addedKeys, grants, replacedKeys, replacementGrants };
    },
    // a remote database (Railway) is far slower than the local one: the default 5 s closed the transaction halfway
    { maxWait: 15_000, timeout: 120_000 },
  );
}
