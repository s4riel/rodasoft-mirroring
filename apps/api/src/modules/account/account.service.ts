import { Injectable } from '@nestjs/common';
import type { AccountProfile, AccountSession } from '@rodasoft/domain';
import { hash, verify } from 'argon2';
import { ClsService } from 'nestjs-cls';
import { AuditService } from '../../common/audit/audit.service';
import type { AppClsStore } from '../../common/cls';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AuthErrors } from '../auth/auth.service';
import type { JwtUser } from '../auth/jwt.strategy';
import { TokensService } from '../auth/tokens.service';
import { isAdminMembership } from '../settings/admin-guard';
import { accountErrors } from './account.errors';
import { describeDevice } from './user-agent';

/** "Mi cuenta" (HU-BC-11, 12): what the signed-in person may change about themselves, and their open sessions. Own data only: no extra permission. */
@Injectable()
export class AccountService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cls: ClsService<AppClsStore>,
    private readonly audit: AuditService,
    private readonly tokens: TokensService,
  ) {}

  async get(me: JwtUser): Promise<AccountProfile> {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: me.sub } });
    const membership = await this.prisma.membership.findUniqueOrThrow({
      where: { id: me.mid },
      include: { role: { select: { id: true, name: true } }, branches: { select: { branch: { select: { id: true, name: true } } } } },
    });
    return {
      name: user.name,
      email: user.email,
      avatarUrl: user.avatarUrl,
      hasPassword: !!user.passwordHash,
      role: membership.role,
      allBranches: membership.allBranches,
      branches: membership.branches.map((b) => b.branch).sort((a, b) => a.name.localeCompare(b.name)),
      lastLoginAt: user.lastLoginAt?.toISOString() ?? null,
    };
  }

  async updateName(me: JwtUser, name: string): Promise<AccountProfile> {
    const before = await this.prisma.user.findUniqueOrThrow({ where: { id: me.sub }, select: { name: true } });
    await this.prisma.user.update({ where: { id: me.sub }, data: { name } });
    await this.audit.log({ action: 'account.update', entity: 'User', entityId: me.sub, before: { name: before.name }, after: { name } });
    return this.get(me);
  }

  /**
   * Changes the password (HU-BC-14). A person who has one gives the current one. Setting a first password is only for administrators:
   * everyone else signs in with Google. Every other session closes; the one making the change stays.
   */
  async changePassword(me: JwtUser, currentPassword: string | undefined, newPassword: string): Promise<void> {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: me.sub } });
    if (user.passwordHash) {
      if (!currentPassword) throw accountErrors.currentPasswordRequired();
      if (!(await verify(user.passwordHash, currentPassword).catch(() => false))) throw accountErrors.invalidCurrentPassword();
    } else if (!(await isAdminMembership(this.prisma, me.mid))) {
      throw AuthErrors.passwordAdminOnly();
    }
    await this.prisma.user.update({ where: { id: me.sub }, data: { passwordHash: await hash(newPassword) } });
    await this.tokens.revokeAllForUserExcept(me.sub, me.fid);
    await this.audit.log({ action: 'account.password.change', entity: 'User', entityId: me.sub, after: { first: !user.passwordHash } });
  }

  async sessions(me: JwtUser): Promise<AccountSession[]> {
    const rows = await this.tokens.activeSessions(me.sub, me.cid);
    return rows
      .sort((a, b) => b.lastActivityAt.getTime() - a.lastActivityAt.getTime())
      .map((row) => ({
        id: row.familyId,
        device: describeDevice(row.userAgent),
        ip: row.ip,
        startedAt: row.startedAt.toISOString(),
        lastActivityAt: row.lastActivityAt.toISOString(),
        current: row.familyId === me.fid,
      }));
  }

  async revokeSession(me: JwtUser, familyId: string): Promise<void> {
    if (familyId === me.fid) throw accountErrors.cannotRevokeCurrent();
    if (!(await this.tokens.revokeFamilyOf(me.sub, me.cid, familyId))) throw accountErrors.sessionNotFound();
    await this.audit.log({ action: 'account.session.revoke', entity: 'User', entityId: me.sub, after: { familyId } });
  }

  /** Closes every session except this one. */
  async revokeOtherSessions(me: JwtUser): Promise<void> {
    const open = await this.tokens.activeSessions(me.sub, me.cid);
    const others = open.filter((s) => s.familyId !== me.fid);
    for (const session of others) await this.tokens.revokeFamilyOf(me.sub, me.cid, session.familyId);
    await this.audit.log({ action: 'account.session.revoke', entity: 'User', entityId: me.sub, after: { all: true, count: others.length } });
  }
}
