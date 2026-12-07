import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type {
  InviteUserInput,
  SettingsUserItem,
  SettingsUserStatus,
  UpdateMembershipInput,
} from '@rodasoft/domain';
import { ClsService } from 'nestjs-cls';
import { AuditService } from '../../../common/audit/audit.service';
import type { AppClsStore } from '../../../common/cls';
import { PrismaService, type TenantTransaction } from '../../../common/prisma/prisma.service';
import { MembershipService } from '../../access/membership.service';
import { isAdminRole, keepAnAdmin } from '../admin-guard';
import { isPrismaError, settingsErrors } from '../settings.errors';
import { InvitationsService } from './invitations.service';

const INCLUDE = {
  user: { select: { id: true, email: true, name: true, avatarUrl: true, lastLoginAt: true } },
  role: { select: { id: true, name: true } },
  branches: { select: { branch: { select: { id: true, name: true } } } },
  invitations: {
    where: { acceptedAt: null, revokedAt: null },
    orderBy: { createdAt: 'desc' },
    take: 1,
    select: { expiresAt: true },
  },
} as const;

type Row = Prisma.MembershipGetPayload<{ include: typeof INCLUDE }>;

const STATUS: Record<string, SettingsUserStatus> = {
  ACTIVE: 'ACTIVE',
  INVITED: 'INVITED',
  INACTIVE: 'INACTIVE',
};

const asClient = (tx: TenantTransaction) => tx as unknown as Prisma.TransactionClient;

export interface UserFilter {
  status?: SettingsUserStatus;
  roleId?: string;
  branchId?: string;
  q?: string;
}

/** Users of the company (HU-CFG-02): invite, change role and scope, deactivate. A user is a membership of this company. */
@Injectable()
export class UsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cls: ClsService<AppClsStore>,
    private readonly audit: AuditService,
    private readonly access: MembershipService,
    private readonly invitations: InvitationsService,
  ) {}

  async list(filter: UserFilter = {}): Promise<SettingsUserItem[]> {
    const q = filter.q?.trim();
    const rows = await this.prisma.tenant.membership.findMany({
      where: {
        ...(filter.status ? { status: filter.status } : {}),
        ...(filter.roleId ? { roleId: filter.roleId } : {}),
        // "branch X" means everyone who may operate it: those with all branches and those who have it
        ...(filter.branchId
          ? { OR: [{ allBranches: true }, { branches: { some: { branchId: filter.branchId } } }] }
          : {}),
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
      orderBy: [{ status: 'asc' }, { user: { name: 'asc' } }],
    });
    return rows.map((row) => this.present(row));
  }

  async invite(input: InviteUserInput): Promise<SettingsUserItem> {
    const companyId = this.cls.get('companyId') ?? '';
    const invitedById = this.cls.get('userId') ?? null;
    const id = await this.inviteInTransaction(input, companyId, invitedById);
    return this.one(id);
  }

  private async inviteInTransaction(
    input: InviteUserInput,
    companyId: string,
    invitedById: string | null,
  ): Promise<string> {
    try {
      return await this.prisma.tenant.$transaction(async (tx) => {
        const role = await tx.role.findFirst({ where: { id: input.roleId }, include: { permissions: true } });
        if (!role) throw settingsErrors.roleNotFound();
        await this.assertMayGrant(role.permissions.map((p) => p.permissionKey));
        const branchIds = await this.checkScope(tx, input.allBranches, input.branchIds);
        let user = await tx.user.findUnique({ where: { email: input.email } });
        if (user && (await tx.membership.findFirst({ where: { userId: user.id }, select: { id: true } })))
          throw settingsErrors.userAlreadyMember();
        user ??= await tx.user.create({ data: { email: input.email, name: input.name } });
        const membership = await tx.membership.create({
          data: {
            companyId,
            userId: user.id,
            roleId: role.id,
            allBranches: input.allBranches,
            status: 'INVITED',
            invitedBy: invitedById,
          },
        });
        if (branchIds.length)
          await tx.membershipBranch.createMany({
            data: branchIds.map((branchId) => ({ membershipId: membership.id, branchId })),
          });
        await this.invitations.issue(
          tx,
          {
            membershipId: membership.id,
            companyId,
            email: user.email,
            name: user.name,
            roleName: role.name,
            invitedByName: await this.nameOf(invitedById),
          },
          invitedById,
        );
        await this.audit.log(
          {
            action: 'settings.user.invite',
            entity: 'Membership',
            entityId: membership.id,
            after: { email: user.email, role: role.name, allBranches: input.allBranches, branchIds },
          },
          asClient(tx),
        );
        return membership.id;
      });
    } catch (error) {
      // two invitations for the same e-mail at once: the second loses on the unique e-mail or membership
      if (isPrismaError(error, 'P2002')) throw settingsErrors.userAlreadyMember();
      throw error;
    }
  }

  /** Whoever holds `settings.users.manage` alone cannot hand out or take away the administrator role: that also needs `settings.roles.manage`. */
  private async assertMayGrant(rolePermissions: readonly string[]): Promise<void> {
    if (!isAdminRole(rolePermissions)) return;
    const caller = this.cls.get('membershipId');
    const held = caller ? await this.access.permissions(caller) : new Set<string>();
    if (!held.has('settings.roles.manage')) throw settingsErrors.noPermission();
  }

  /** A new link for a user who has not accepted yet (or whose link expired). */
  async resend(id: string): Promise<SettingsUserItem> {
    const invitedById = this.cls.get('userId') ?? null;
    await this.prisma.tenant.$transaction(async (tx) => {
      const row = await tx.membership.findFirst({ where: { id }, include: INCLUDE });
      if (!row) throw settingsErrors.userNotFound();
      if (row.status !== 'INVITED') throw settingsErrors.notInvited();
      const companyId = this.cls.get('companyId') ?? '';
      await this.invitations.issue(
        tx,
        {
          membershipId: id,
          companyId,
          email: row.user.email,
          name: row.user.name,
          roleName: row.role.name,
          invitedByName: await this.nameOf(invitedById),
        },
        invitedById,
      );
      await this.audit.log(
        {
          action: 'settings.user.resend-invitation',
          entity: 'Membership',
          entityId: id,
          after: { email: row.user.email },
        },
        asClient(tx),
      );
    });
    return this.one(id);
  }

  /** Changes the role and/or the branches a user may operate. Taking the role away from the last administrator is refused (`LAST_ADMIN`). */
  async update(id: string, input: UpdateMembershipInput): Promise<SettingsUserItem> {
    await this.prisma.tenant.$transaction(async (tx) => {
      const current = await tx.membership.findFirst({ where: { id }, include: INCLUDE });
      if (!current) throw settingsErrors.userNotFound();
      if (input.roleId && input.roleId !== current.roleId) {
        const target = await tx.role.findFirst({
          where: { id: input.roleId },
          include: { permissions: true },
        });
        if (!target) throw settingsErrors.roleNotFound();
        const from = await tx.role.findFirst({
          where: { id: current.roleId },
          include: { permissions: true },
        });
        // giving someone the administrator role, or taking it away, needs the permission to manage roles too
        await this.assertMayGrant(target.permissions.map((p) => p.permissionKey));
        await this.assertMayGrant((from?.permissions ?? []).map((p) => p.permissionKey));
      }
      const allBranches = input.allBranches ?? current.allBranches;
      const branchIds =
        input.allBranches === true
          ? []
          : await this.checkScope(
              tx,
              allBranches,
              input.branchIds ?? current.branches.map((b) => b.branch.id),
            );
      await keepAnAdmin(tx, this.cls.get('companyId') ?? '', async () => {
        await tx.membership.update({
          where: { id },
          data: { ...(input.roleId ? { roleId: input.roleId } : {}), allBranches },
        });
        if (input.branchIds !== undefined || input.allBranches !== undefined) {
          await tx.membershipBranch.deleteMany({ where: { membershipId: id } });
          if (branchIds.length)
            await tx.membershipBranch.createMany({
              data: branchIds.map((branchId) => ({ membershipId: id, branchId })),
            });
        }
      });
      await this.audit.log(
        {
          action: 'settings.user.update',
          entity: 'Membership',
          entityId: id,
          before: {
            roleId: current.roleId,
            allBranches: current.allBranches,
            branchIds: current.branches.map((b) => b.branch.id),
          },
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
      await keepAnAdmin(tx, this.cls.get('companyId') ?? '', () =>
        tx.membership.update({ where: { id }, data: { status: 'INACTIVE' } }),
      );
      await this.invitations.revoke(tx, id);
      await this.audit.log(
        {
          action: 'settings.user.deactivate',
          entity: 'Membership',
          entityId: id,
          before: { status: current.status },
          after: { status: 'INACTIVE' },
        },
        asClient(tx),
      );
    });
    this.access.invalidate(id);
    return this.one(id);
  }

  /** Back to ACTIVE, or back to INVITED (with a new link) when the person never set a way to sign in. */
  async reactivate(id: string): Promise<SettingsUserItem> {
    const invitedById = this.cls.get('userId') ?? null;
    await this.prisma.tenant.$transaction(async (tx) => {
      const row = await tx.membership.findFirst({ where: { id }, include: INCLUDE });
      if (!row) throw settingsErrors.userNotFound();
      // only a deactivated person comes back this way: an invited one accepts the invitation instead
      if (row.status !== 'INACTIVE') return;
      const user = await tx.user.findUniqueOrThrow({
        where: { id: row.user.id },
        select: { passwordHash: true, googleSub: true, lastLoginAt: true },
      });
      const neverSignedIn = !user.passwordHash && !user.googleSub && !user.lastLoginAt;
      const status = neverSignedIn ? 'INVITED' : 'ACTIVE';
      await tx.membership.update({ where: { id }, data: { status } });
      if (neverSignedIn) {
        const companyId = this.cls.get('companyId') ?? '';
        await this.invitations.issue(
          tx,
          {
            membershipId: id,
            companyId,
            email: row.user.email,
            name: row.user.name,
            roleName: row.role.name,
            invitedByName: await this.nameOf(invitedById),
          },
          invitedById,
        );
      }
      await this.audit.log(
        {
          action: 'settings.user.reactivate',
          entity: 'Membership',
          entityId: id,
          before: { status: row.status },
          after: { status },
        },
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
  private async checkScope(
    tx: TenantTransaction,
    allBranches: boolean,
    branchIds: string[],
  ): Promise<string[]> {
    if (allBranches) return [];
    const unique = [...new Set(branchIds)];
    if (unique.length === 0) throw settingsErrors.scopeRequired();
    if ((await tx.branch.count({ where: { id: { in: unique } } })) !== unique.length)
      throw settingsErrors.branchNotFound();
    return unique;
  }

  private async nameOf(userId: string | null): Promise<string | null> {
    if (!userId) return null;
    return (
      (await this.prisma.user.findUnique({ where: { id: userId }, select: { name: true } }))?.name ?? null
    );
  }

  private present(row: Row): SettingsUserItem {
    const expiresAt = row.invitations[0]?.expiresAt ?? null;
    return {
      membershipId: row.id,
      userId: row.user.id,
      name: row.user.name,
      email: row.user.email,
      avatarUrl: row.user.avatarUrl,
      roleId: row.role.id,
      roleName: row.role.name,
      allBranches: row.allBranches,
      branches: row.branches.map((b) => b.branch).sort((a, b) => a.name.localeCompare(b.name)),
      status: STATUS[row.status] ?? 'INACTIVE',
      lastLoginAt: row.user.lastLoginAt?.toISOString() ?? null,
      invitationExpiresAt: expiresAt?.toISOString() ?? null,
      invitationExpired: row.status === 'INVITED' && (!expiresAt || expiresAt < new Date()),
      isSelf: row.id === this.cls.get('membershipId'),
    };
  }
}
