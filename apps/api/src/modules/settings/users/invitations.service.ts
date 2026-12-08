import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Prisma } from '@prisma/client';
import type { InvitationLookup } from '@rodasoft/domain';
import { hash } from 'argon2';
import { AuditService } from '../../../common/audit/audit.service';
import { OutboxService } from '../../../common/outbox/outbox.service';
import { PrismaService, type TenantTransaction } from '../../../common/prisma/prisma.service';
import { randomToken, SecretsService, sha256 } from '../../../common/security/secrets.service';
import { SettingsService } from '../../../common/settings/settings.service';
import type { Env } from '../../../config/env';
import { settingsErrors } from '../settings.errors';

export interface InvitationTarget {
  membershipId: string;
  companyId: string;
  email: string;
  name: string;
  roleName: string;
  invitedByName: string | null;
}

/**
 * The invitation link of a new user (HU-CFG-02): a random token whose sha256 is the only thing stored, valid for
 * `settings.invitationTtlHours`. The e-mail goes through the outbox in the same transaction as the invitation.
 */
@Injectable()
export class InvitationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService<Env, true>,
    private readonly settings: SettingsService,
    private readonly outbox: OutboxService,
    private readonly audit: AuditService,
    private readonly secrets: SecretsService,
  ) {}

  /** Creates a fresh invitation (the earlier open ones stop working) and queues its e-mail. Returns when the link expires. */
  async issue(tx: TenantTransaction, target: InvitationTarget, createdById: string | null): Promise<Date> {
    const company = await this.prisma.company.findUniqueOrThrow({ where: { id: target.companyId }, select: { slug: true, tradeName: true } });
    const ttlHours = await this.settings.get('settings.invitationTtlHours', tx);
    const token = randomToken(32);
    const expiresAt = new Date(Date.now() + ttlHours * 3_600_000);
    await tx.invitation.updateMany({ where: { membershipId: target.membershipId, acceptedAt: null, revokedAt: null }, data: { revokedAt: new Date() } });
    await tx.invitation.create({ data: { companyId: target.companyId, membershipId: target.membershipId, tokenHash: sha256(token), expiresAt, createdById } });
    // the outbox row stays in the database after delivery, so the token goes in it sealed (AES-GCM, SECRETS_KEY); the worker opens it to build the link
    const acceptUrl = `${this.config.get('ERP_PUBLIC_URL').replace('{company}', company.slug)}/accept-invitation`;
    const sealedToken = this.secrets.encrypt(token);
    await this.outbox.publish(
      'auth.invitation',
      { email: target.email, name: target.name, acceptUrl, sealedToken, company: company.tradeName, role: target.roleName, invitedBy: target.invitedByName, expiresAt: expiresAt.toISOString(), ttlHours },
      { tx, companyId: target.companyId },
    );
    return expiresAt;
  }

  /** Revokes the open invitations of a membership (it was deactivated). */
  async revoke(tx: TenantTransaction, membershipId: string): Promise<void> {
    await tx.invitation.updateMany({ where: { membershipId, acceptedAt: null, revokedAt: null }, data: { revokedAt: new Date() } });
  }

  /** Public: who the link is for, so the page can greet them. */
  async lookup(token: string): Promise<InvitationLookup> {
    const found = await this.find(token);
    return { email: found.membership.user.email, name: found.membership.user.name, companyName: found.membership.company.tradeName, needsPassword: !found.membership.user.passwordHash };
  }

  /** Public: sets the password (when the person has none) and turns the membership ACTIVE. */
  async accept(token: string, password: string | undefined): Promise<void> {
    const found = await this.find(token);
    const user = found.membership.user;
    if (!user.passwordHash && !password) throw settingsErrors.passwordRequired();
    const passwordHash = !user.passwordHash && password ? await hash(password) : undefined;
    await this.prisma.$transaction(async (tx) => {
      // the conditional update makes a double click or a second tab lose: only one request consumes the link
      const consumed = await tx.invitation.updateMany({ where: { id: found.id, acceptedAt: null, revokedAt: null }, data: { acceptedAt: new Date() } });
      if (consumed.count !== 1) throw settingsErrors.invitationInvalid();
      if (passwordHash) await tx.user.update({ where: { id: user.id }, data: { passwordHash } });
      await tx.membership.update({ where: { id: found.membershipId }, data: { status: 'ACTIVE' } });
      await this.audit.log({ action: 'settings.invitation.accept', entity: 'Membership', entityId: found.membershipId, companyId: found.companyId, userId: user.id }, tx as Prisma.TransactionClient);
    });
  }

  private async find(token: string) {
    const found = await this.prisma.invitation.findUnique({
      where: { tokenHash: sha256(token) },
      include: { membership: { include: { user: true, company: { select: { tradeName: true, status: true } } } } },
    });
    if (!found || found.acceptedAt || found.revokedAt || found.expiresAt < new Date() || found.membership.status !== 'INVITED' || found.membership.company.status !== 'ACTIVE') {
      throw settingsErrors.invitationInvalid();
    }
    return found;
  }
}
