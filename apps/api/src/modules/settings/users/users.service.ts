import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { isStrongPassword, type ApproveUserInput, type SettingsUserItem, type SettingsUserStatus, type TemporaryPasswordResult, type UpdateMembershipInput } from '@rodasoft/domain';
import { hash } from 'argon2';
import { randomInt } from 'node:crypto';
import { ClsService } from 'nestjs-cls';
import { AuditService } from '../../../common/audit/audit.service';
import type { AppClsStore } from '../../../common/cls';
import { PrismaService, type TenantTransaction } from '../../../common/prisma/prisma.service';
import { MembershipService } from '../../access/membership.service';
import { AuthService } from '../../auth/auth.service';
import { TokensService } from '../../auth/tokens.service';
import { isAdminRole, keepAnAdmin } from '../admin-guard';
import { settingsErrors } from '../settings.errors';

const INCLUDE = {
  user: { select: { id: true, email: true, name: true, avatarUrl: true, lastLoginAt: true, status: true } },
  role: { select: { id: true, name: true, permissions: { select: { permissionKey: true } } } },
  branches: { select: { branch: { select: { id: true, name: true } } } },
} as const;

type Row = Prisma.MembershipGetPayload<{ include: typeof INCLUDE }>;

const asClient = (tx: TenantTransaction) => tx as unknown as Prisma.TransactionClient;

export interface UserFilter {
  status?: SettingsUserStatus;
  roleId?: string;
  branchId?: string;
  q?: string;
}

/**
 * Users of the company (HU-CFG-02, HU-BC-14): people ask for access by signing in with Google and an administrator approves or
 * rejects them; approved users get a role and the branches they may operate. A user is a membership of this company.
 */
@Injectable()
export class UsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cls: ClsService<AppClsStore>,
    private readonly audit: AuditService,
    private readonly access: MembershipService,
    private readonly tokens: TokensService,
    private readonly auth: AuthService,
  ) {}

  async list(filter: UserFilter = {}): Promise<SettingsUserItem[]> {
    const q = filter.q?.trim();
    const rows = await this.prisma.tenant.membership.findMany({
      where: {
        ...(filter.status ? { status: filter.status } : {}),
        ...(filter.roleId ? { roleId: filter.roleId } : {}),
        // "branch X" means everyone who may operate it: those with all branches and those who have it
        ...(filter.branchId ? { OR: [{ allBranches: true }, { branches: { some: { branchId: filter.branchId } } }] } : {}),
        ...(q
          ? {
              user: {
                OR: [
                  { name: { contains: q, mode: 'insensitive' as const } },
                  { email: { contains: q, mode: 'insensitive' as const } },
                ],
              },
            }
          : {}),
      },
      include: INCLUDE,
      orderBy: [{ status: 'asc' }, { requestedAt: 'asc' }, { user: { name: 'asc' } }],
    });
    return Promise.all(rows.map((row) => this.present(row)));
  }

  /** How many people wait for approval (the badge of the Usuarios tab). */
  async pendingCount(): Promise<{ count: number }> {
    return { count: await this.prisma.tenant.membership.count({ where: { status: 'PENDING' } }) };
  }

  /**
   * Hands out a role (or takes it away): whoever holds `settings.roles.manage` may do it with any role; everyone else only with a role whose
   * permissions are all among their own. So `settings.users.manage` alone never raises anyone above the person who acts (nor to administrator).
   */
  private async assertMayGrant(rolePermissions: readonly string[]): Promise<void> {
    const caller = this.cls.get('membershipId');
    const held = caller ? await this.access.permissions(caller) : new Set<string>();
    if (held.has('settings.roles.manage')) return;
    if (isAdminRole(rolePermissions) || rolePermissions.some((key) => !held.has(key))) throw settingsErrors.noPermission();
  }

  /** Enables a pending request: role and scope are set and the person can sign in from now on. */
  async approve(id: string, input: ApproveUserInput): Promise<SettingsUserItem> {
    const approvedBy = this.cls.get('userId') ?? null;
    await this.prisma.tenant.$transaction(async (tx) => {
      const row = await tx.membership.findFirst({ where: { id }, include: INCLUDE });
      if (!row) throw settingsErrors.userNotFound();
      if (row.status !== 'PENDING') throw settingsErrors.notPending();
      if (row.user.status !== 'ACTIVE') throw settingsErrors.userDisabled();
      const role = await tx.role.findFirst({ where: { id: input.roleId }, include: { permissions: true } });
      if (!role) throw settingsErrors.roleNotFound();
      await this.assertMayGrant(role.permissions.map((p) => p.permissionKey));
      const branchIds = await this.checkScope(tx, input.allBranches, input.branchIds);
      // two administrators at once: only the first one's update finds the request still pending
      const won = await tx.membership.updateMany({
        where: { id, status: 'PENDING' },
        data: { status: 'ACTIVE', roleId: role.id, allBranches: input.allBranches, approvedBy, approvedAt: new Date(), rejectedBy: null, rejectedAt: null },
      });
      if (won.count === 0) throw settingsErrors.notPending();
      await tx.membershipBranch.deleteMany({ where: { membershipId: id } });
      if (branchIds.length) await tx.membershipBranch.createMany({ data: branchIds.map((branchId) => ({ membershipId: id, branchId })) });
      await this.audit.log(
        {
          action: 'settings.user.approve',
          entity: 'Membership',
          entityId: id,
          before: { status: row.status },
          after: { status: 'ACTIVE', email: row.user.email, role: role.name, allBranches: input.allBranches, branchIds },
        },
        asClient(tx),
      );
    });
    this.access.invalidate(id);
    return this.one(id);
  }

  async reject(id: string): Promise<SettingsUserItem> {
    const rejectedBy = this.cls.get('userId') ?? null;
    await this.prisma.tenant.$transaction(async (tx) => {
      const row = await tx.membership.findFirst({ where: { id } });
      if (!row) throw settingsErrors.userNotFound();
      if (row.status !== 'PENDING') throw settingsErrors.notPending();
      const won = await tx.membership.updateMany({ where: { id, status: 'PENDING' }, data: { status: 'REJECTED', rejectedBy, rejectedAt: new Date() } });
      if (won.count === 0) throw settingsErrors.notPending();
      await this.audit.log(
        { action: 'settings.user.reject', entity: 'Membership', entityId: id, before: { status: row.status }, after: { status: 'REJECTED' } },
        asClient(tx),
      );
    });
    this.access.invalidate(id);
    return this.one(id);
  }

  /** Deletes a rejected request, so the person may ask for access again. */
  async removeRequest(id: string): Promise<void> {
    await this.prisma.tenant.$transaction(async (tx) => {
      const row = await tx.membership.findFirst({ where: { id }, include: { user: { select: { email: true } } } });
      if (!row) throw settingsErrors.userNotFound();
      if (row.status !== 'REJECTED') throw settingsErrors.notRejected();
      await tx.membership.delete({ where: { id } });
      await this.audit.log(
        { action: 'settings.user.request.remove', entity: 'Membership', entityId: id, before: { status: row.status, email: row.user.email } },
        asClient(tx),
      );
    });
    this.access.invalidate(id);
  }

  /** Changes the role and/or the branches a user may operate. Taking the role away from the last administrator is refused (`LAST_ADMIN`). */
  async update(id: string, input: UpdateMembershipInput): Promise<SettingsUserItem> {
    await this.prisma.tenant.$transaction(async (tx) => {
      const current = await tx.membership.findFirst({ where: { id }, include: INCLUDE });
      if (!current) throw settingsErrors.userNotFound();
      // a request still waiting (or turned down) has no role to change: it is approved first
      if (current.status === 'PENDING' || current.status === 'REJECTED' || !current.roleId) throw settingsErrors.notApproved();
      if (input.roleId && input.roleId !== current.roleId) {
        const target = await tx.role.findFirst({ where: { id: input.roleId }, include: { permissions: true } });
        if (!target) throw settingsErrors.roleNotFound();
        const from = await tx.role.findFirst({ where: { id: current.roleId }, include: { permissions: true } });
        // giving someone the administrator role, or taking it away, needs the permission to manage roles too
        await this.assertMayGrant(target.permissions.map((p) => p.permissionKey));
        await this.assertMayGrant((from?.permissions ?? []).map((p) => p.permissionKey));
      }
      const allBranches = input.allBranches ?? current.allBranches;
      const branchIds =
        input.allBranches === true ? [] : await this.checkScope(tx, allBranches, input.branchIds ?? current.branches.map((b) => b.branch.id));
      await keepAnAdmin(tx, this.cls.get('companyId') ?? '', async () => {
        await tx.membership.update({ where: { id }, data: { ...(input.roleId ? { roleId: input.roleId } : {}), allBranches } });
        if (input.branchIds !== undefined || input.allBranches !== undefined) {
          await tx.membershipBranch.deleteMany({ where: { membershipId: id } });
          if (branchIds.length) await tx.membershipBranch.createMany({ data: branchIds.map((branchId) => ({ membershipId: id, branchId })) });
        }
      });
      await this.audit.log(
        {
          action: 'settings.user.update',
          entity: 'Membership',
          entityId: id,
          before: { roleId: current.roleId, allBranches: current.allBranches, branchIds: current.branches.map((b) => b.branch.id) },
          after: { roleId: input.roleId ?? current.roleId, allBranches, branchIds },
        },
        asClient(tx),
      );
    });
    this.access.invalidate(id);
    return this.one(id);
  }

  async deactivate(id: string): Promise<SettingsUserItem> {
    if (id === this.cls.get('membershipId')) throw settingsErrors.cannotDeactivateSelf();
    await this.prisma.tenant.$transaction(async (tx) => {
      const current = await tx.membership.findFirst({ where: { id } });
      if (!current) throw settingsErrors.userNotFound();
      // only an enabled person is deactivated; a request is rejected instead
      if (current.status !== 'ACTIVE') throw settingsErrors.notApproved();
      await keepAnAdmin(tx, this.cls.get('companyId') ?? '', () => tx.membership.update({ where: { id }, data: { status: 'INACTIVE' } }));
      // their open sessions end now; the access token already in hand stops working with the membership check of the guard
      await this.tokens.revokeAllForUserInCompany(current.userId, current.companyId);
      await this.audit.log(
        { action: 'settings.user.deactivate', entity: 'Membership', entityId: id, before: { status: current.status }, after: { status: 'INACTIVE' } },
        asClient(tx),
      );
    });
    this.access.invalidate(id);
    return this.one(id);
  }

  /** Closes every open session of a user in this company (lost device, suspicion of misuse). */
  async revokeSessions(id: string): Promise<SettingsUserItem> {
    const row = await this.prisma.tenant.membership.findFirst({ where: { id }, select: { userId: true, companyId: true } });
    if (!row) throw settingsErrors.userNotFound();
    await this.tokens.revokeAllForUserInCompany(row.userId, row.companyId);
    await this.audit.log({ action: 'settings.user.sessions.revoke', entity: 'Membership', entityId: id });
    return this.one(id);
  }

  /** Lets an e-mail locked by failed password attempts try again (HU-BC-13). */
  async unlock(id: string): Promise<SettingsUserItem> {
    const row = await this.prisma.tenant.membership.findFirst({ where: { id }, select: { user: { select: { email: true } } } });
    if (!row) throw settingsErrors.userNotFound();
    await this.auth.unlock(row.user.email);
    await this.audit.log({ action: 'settings.user.unlock', entity: 'Membership', entityId: id });
    return this.one(id);
  }

  /**
   * Recovery without e-mail (HU-BC-14): an administrator with `settings.roles.manage` sets a temporary password for ANOTHER administrator.
   * It is shown once; their sessions close and their lock is lifted.
   */
  async setTemporaryPassword(id: string): Promise<TemporaryPasswordResult> {
    if (id === this.cls.get('membershipId')) throw settingsErrors.cannotSetOwnPassword();
    const row = await this.prisma.tenant.membership.findFirst({ where: { id }, include: INCLUDE });
    if (!row) throw settingsErrors.userNotFound();
    if (row.status !== 'ACTIVE' || !row.role || !isAdminRole(row.role.permissions.map((p) => p.permissionKey))) throw settingsErrors.targetNotAdmin();
    const password = temporaryPassword();
    await this.prisma.user.update({ where: { id: row.user.id }, data: { passwordHash: await hash(password) } });
    await this.tokens.revokeAllForUser(row.user.id);
    await this.auth.unlock(row.user.email);
    await this.audit.log({ action: 'settings.user.password.set', entity: 'Membership', entityId: id, after: { email: row.user.email } });
    return { password };
  }

  /** INACTIVE back to ACTIVE; a request (pending or rejected) is approved or removed instead. */
  async reactivate(id: string): Promise<SettingsUserItem> {
    await this.prisma.tenant.$transaction(async (tx) => {
      const row = await tx.membership.findFirst({ where: { id } });
      if (!row) throw settingsErrors.userNotFound();
      if (row.status !== 'INACTIVE') throw settingsErrors.notInactive();
      await tx.membership.update({ where: { id }, data: { status: 'ACTIVE' } });
      await this.audit.log(
        { action: 'settings.user.reactivate', entity: 'Membership', entityId: id, before: { status: row.status }, after: { status: 'ACTIVE' } },
        asClient(tx),
      );
    });
    this.access.invalidate(id);
    return this.one(id);
  }

  private async one(id: string): Promise<SettingsUserItem> {
    const row = await this.prisma.tenant.membership.findFirst({ where: { id }, include: INCLUDE });
    if (!row) throw settingsErrors.userNotFound();
    return this.present(row);
  }

  /** The branches of a scope must exist in this company, and a scope that is not "all" needs at least one. */
  private async checkScope(tx: TenantTransaction, allBranches: boolean, branchIds: string[]): Promise<string[]> {
    if (allBranches) return [];
    const unique = [...new Set(branchIds)];
    if (unique.length === 0) throw settingsErrors.scopeRequired();
    if ((await tx.branch.count({ where: { id: { in: unique } } })) !== unique.length) throw settingsErrors.branchNotFound();
    return unique;
  }

  private async present(row: Row): Promise<SettingsUserItem> {
    const lockedUntil = row.status === 'ACTIVE' ? await this.auth.lockedUntil(row.user.email) : null;
    return {
      membershipId: row.id,
      userId: row.user.id,
      name: row.user.name,
      email: row.user.email,
      avatarUrl: row.user.avatarUrl,
      roleId: row.role?.id ?? null,
      roleName: row.role?.name ?? null,
      allBranches: row.allBranches,
      branches: row.branches.map((b) => b.branch).sort((a, b) => a.name.localeCompare(b.name)),
      status: row.status,
      lastLoginAt: row.user.lastLoginAt?.toISOString() ?? null,
      requestedAt: row.requestedAt?.toISOString() ?? null,
      lockedUntil: lockedUntil?.toISOString() ?? null,
      isAdmin: !!row.role && isAdminRole(row.role.permissions.map((p) => p.permissionKey)),
      isSelf: row.id === this.cls.get('membershipId'),
    };
  }
}

/** No look-alike characters (0/O, 1/l/I): the administrator reads it out loud or types it from a screen. */
const PASSWORD_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';

/** A random password of 16 characters that meets the password policy. */
export function temporaryPassword(): string {
  for (;;) {
    const candidate = Array.from({ length: 16 }, () => PASSWORD_ALPHABET[randomInt(PASSWORD_ALPHABET.length)]).join('');
    if (isStrongPassword(candidate)) return candidate;
  }
}
