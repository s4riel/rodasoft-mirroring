import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  ALL_PERMISSIONS,
  PERMISSION_MODULE_LABELS,
  PERMISSIONS,
  type Permission,
  type PermissionGroup,
  type RoleItem,
  type SaveRoleInput,
  type UpdateRoleInput,
} from '@rodasoft/domain';
import { ClsService } from 'nestjs-cls';
import { AuditService } from '../../../common/audit/audit.service';
import type { AppClsStore } from '../../../common/cls';
import { PrismaService, type TenantTransaction } from '../../../common/prisma/prisma.service';
import { MembershipService } from '../../access/membership.service';
import { isPrismaError } from '../settings.errors';
import { keepAnAdmin } from '../admin-guard';
import { settingsErrors } from '../settings.errors';

type Row = Prisma.RoleGetPayload<{
  include: { permissions: { select: { permissionKey: true } }; _count: { select: { memberships: true } } };
}>;

const INCLUDE = {
  permissions: { select: { permissionKey: true } },
  _count: { select: { memberships: true } },
} as const;

const present = (row: Row): RoleItem => ({
  id: row.id,
  key: row.key,
  name: row.name,
  description: row.description,
  isSystem: row.isSystem,
  userCount: row._count.memberships,
  permissions: row.permissions.map((p) => p.permissionKey as Permission).sort(),
});

const slugOf = (name: string): string =>
  name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40) || 'rol';

const asClient = (tx: TenantTransaction) => tx as unknown as Prisma.TransactionClient;

/** Roles and their permission matrix (HU-CFG-02). System roles can be edited but not deleted; a role with users cannot be deleted. */
@Injectable()
export class RolesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cls: ClsService<AppClsStore>,
    private readonly audit: AuditService,
    private readonly access: MembershipService,
  ) {}

  /** The permission catalog grouped by module, with the Spanish labels. */
  catalog(): PermissionGroup[] {
    const groups = new Map<string, PermissionGroup>();
    for (const key of ALL_PERMISSIONS) {
      const module = key.split('.')[0] as string;
      const group = groups.get(module) ?? {
        module,
        label: PERMISSION_MODULE_LABELS[module] ?? module,
        permissions: [],
      };
      group.permissions.push({ key, label: PERMISSIONS[key] });
      groups.set(module, group);
    }
    return [...groups.values()];
  }

  async list(): Promise<RoleItem[]> {
    const rows = await this.prisma.tenant.role.findMany({
      include: INCLUDE,
      orderBy: [{ isSystem: 'desc' }, { name: 'asc' }],
    });
    return rows.map(present);
  }

  async create(input: SaveRoleInput): Promise<RoleItem> {
    try {
      return await this.createInTransaction(input);
    } catch (error) {
      // two roles with the same name (and so the same key) created at once: the second loses on the unique key
      if (isPrismaError(error, 'P2002')) throw settingsErrors.roleNameTaken();
      throw error;
    }
  }

  private createInTransaction(input: SaveRoleInput): Promise<RoleItem> {
    const companyId = this.cls.get('companyId') ?? '';
    return this.prisma.tenant.$transaction(async (tx) => {
      await this.assertNameFree(tx, input.name);
      let permissionKeys: string[] = [];
      if (input.copyFromRoleId) {
        const source = await tx.role.findFirst({
          where: { id: input.copyFromRoleId },
          include: { permissions: true },
        });
        if (!source) throw settingsErrors.roleNotFound();
        permissionKeys = source.permissions.map((p) => p.permissionKey);
      }
      const base = `custom-${slugOf(input.name)}`;
      let key = base;
      for (let n = 2; await tx.role.findFirst({ where: { key }, select: { id: true } }); n++)
        key = `${base}-${n}`;
      const role = await tx.role.create({
        data: { companyId, key, name: input.name, description: input.description ?? null, isSystem: false },
      });
      if (permissionKeys.length)
        await tx.rolePermission.createMany({
          data: permissionKeys.map((permissionKey) => ({ roleId: role.id, permissionKey })),
        });
      const row = await tx.role.findFirstOrThrow({ where: { id: role.id }, include: INCLUDE });
      await this.audit.log(
        {
          action: 'settings.role.create',
          entity: 'Role',
          entityId: role.id,
          after: {
            key,
            name: input.name,
            copiedFrom: input.copyFromRoleId ?? null,
            permissions: permissionKeys.length,
          },
        },
        asClient(tx),
      );
      return present(row);
    });
  }

  async update(id: string, input: UpdateRoleInput): Promise<RoleItem> {
    return this.prisma.tenant.$transaction(async (tx) => {
      const current = await tx.role.findFirst({ where: { id } });
      if (!current) throw settingsErrors.roleNotFound();
      if (input.name !== undefined && input.name !== current.name)
        await this.assertNameFree(tx, input.name, id);
      await tx.role.update({ where: { id }, data: input });
      const row = await tx.role.findFirstOrThrow({ where: { id }, include: INCLUDE });
      await this.audit.log(
        {
          action: 'settings.role.update',
          entity: 'Role',
          entityId: id,
          before: { name: current.name, description: current.description },
          after: { name: row.name, description: row.description },
        },
        asClient(tx),
      );
      return present(row);
    });
  }

  /** Replaces the permissions of a role. The company must keep an administrator, so the change is refused (`LAST_ADMIN`) if it takes the last one away. */
  async setPermissions(id: string, keys: string[]): Promise<RoleItem> {
    const unknown = keys.filter((key) => !(key in PERMISSIONS));
    if (unknown.length) throw settingsErrors.permissionUnknown(unknown);
    const wanted = [...new Set(keys)];
    const row = await this.prisma.tenant.$transaction(async (tx) => {
      const current = await tx.role.findFirst({ where: { id }, include: { permissions: true } });
      if (!current) throw settingsErrors.roleNotFound();
      await keepAnAdmin(tx, this.cls.get('companyId') ?? '', async () => {
        await tx.rolePermission.deleteMany({ where: { roleId: id } });
        await tx.rolePermission.createMany({
          data: wanted.map((permissionKey) => ({ roleId: id, permissionKey })),
        });
      });
      const before = current.permissions.map((p) => p.permissionKey).sort();
      const after = [...wanted].sort();
      await this.audit.log(
        {
          action: 'settings.role.permissions',
          entity: 'Role',
          entityId: id,
          before: { permissions: before },
          after: {
            permissions: after,
            added: after.filter((k) => !before.includes(k)),
            removed: before.filter((k) => !after.includes(k)),
          },
        },
        asClient(tx),
      );
      return tx.role.findFirstOrThrow({ where: { id }, include: INCLUDE });
    });
    this.access.invalidate();
    return present(row);
  }

  async remove(id: string): Promise<void> {
    try {
      await this.removeInTransaction(id);
    } catch (error) {
      // someone was given the role while it was being deleted
      if (isPrismaError(error, 'P2003')) throw settingsErrors.roleInUse();
      throw error;
    }
  }

  private async removeInTransaction(id: string): Promise<void> {
    await this.prisma.tenant.$transaction(async (tx) => {
      const current = await tx.role.findFirst({
        where: { id },
        include: { _count: { select: { memberships: true } } },
      });
      if (!current) throw settingsErrors.roleNotFound();
      if (current.isSystem) throw settingsErrors.systemRoleDelete();
      if (current._count.memberships > 0) throw settingsErrors.roleInUse();
      await tx.role.delete({ where: { id } });
      await this.audit.log(
        {
          action: 'settings.role.delete',
          entity: 'Role',
          entityId: id,
          before: { key: current.key, name: current.name },
        },
        asClient(tx),
      );
    });
  }

  private async assertNameFree(tx: TenantTransaction, name: string, exceptId?: string): Promise<void> {
    const taken = await tx.role.findFirst({
      where: { name: { equals: name, mode: 'insensitive' }, ...(exceptId ? { NOT: { id: exceptId } } : {}) },
      select: { id: true },
    });
    if (taken) throw settingsErrors.roleNameTaken();
  }
}
