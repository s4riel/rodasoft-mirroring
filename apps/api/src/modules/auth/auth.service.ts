import { ForbiddenException, HttpException, Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { RecordStatus } from '@prisma/client';
import { settingOrDefault } from '@rodasoft/domain';
import { hash, verify } from 'argon2';
import Redis from 'ioredis';
import { AuditService } from '../../common/audit/audit.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { InjectRedis } from '../../common/redis/redis.provider';
import { randomToken, sha256 } from '../../common/security/secrets.service';
import type { Env } from '../../config/env';
import { isAdminMembership } from '../settings/admin-guard';
import { CompaniesService } from '../tenancy/companies.service';
import type { GoogleUser } from './google.strategy';
import type { JwtUser } from './jwt.strategy';
import { ClientMeta, TokensService } from './tokens.service';

/** Error codes the ERP translates into screens (BC-01b, BC-04, HU-BC-14). */
export const AuthErrors = {
  invalidCredentials: () => new UnauthorizedException({ code: 'INVALID_CREDENTIALS', message: 'Incorrect e-mail or password' }),
  noAccess: () => new ForbiddenException({ code: 'NO_ACCESS', message: 'Your account has no access to this company' }),
  /** The person asked for access and an administrator has not enabled them yet. */
  accessPending: () => new ForbiddenException({ code: 'ACCESS_PENDING', message: 'Your access request is waiting for an administrator' }),
  accessRejected: () => new ForbiddenException({ code: 'ACCESS_REJECTED', message: 'Your access request was rejected' }),
  tooManyPending: () => new ForbiddenException({ code: 'TOO_MANY_PENDING_REQUESTS', message: 'The company has too many pending access requests. Try again later.' }),
  /** Password sign-in of a person who is not an administrator (HU-BC-14): Google is their way in. */
  passwordAdminOnly: () => new ForbiddenException({ code: 'PASSWORD_LOGIN_ADMIN_ONLY', message: 'Password sign-in is only for administrators. Sign in with Google.' }),
  /** Too many failed attempts (HU-BC-13): 429 with the seconds left in `details`. */
  accountLocked: (retryAfterSeconds: number) =>
    new HttpException({ code: 'ACCOUNT_LOCKED', message: 'Too many failed attempts. Try again later or ask an administrator to unlock the account.', details: { retryAfterSeconds } }, 429),
  accountDisabled: () => new ForbiddenException({ code: 'ACCOUNT_DISABLED', message: 'Your account is disabled. Contact the administrator.' }),
};

@Injectable()
export class AuthService {
  /** filler hash: equalizes response time when the e-mail does not exist */
  private readonly dummyHash = hash(randomToken(16));

  constructor(
    private readonly prisma: PrismaService,
    private readonly tokens: TokensService,
    private readonly companies: CompaniesService,
    private readonly audit: AuditService,
    private readonly config: ConfigService<Env, true>,
    @InjectRedis() private readonly redis: Redis,
  ) {}

  /**
   * Sign-in with e-mail and password (HU-BC-14): open to administrators; any other role only while `AUTH_PASSWORD_LOGIN_ALL_ROLES` is on
   * (development and e2e). A wrong password always answers `INVALID_CREDENTIALS`, whatever the role, so roles cannot be probed.
   * Failed attempts per e-mail lock it for a while (HU-BC-13).
   */
  async login(slug: string, email: string, password: string, meta: ClientMeta) {
    const companyId = await this.companies.idBySlug(slug);
    const normalized = email.trim().toLowerCase();
    const user = await this.prisma.user.findUnique({ where: { email: normalized } });
    // the lock is checked first, but the hash still runs so a locked e-mail answers in the same time as any other
    const locked = await this.lockSecondsLeft(normalized);
    const ok = await verify(user?.passwordHash ?? (await this.dummyHash), password).catch(() => false);
    if (locked > 0) throw AuthErrors.accountLocked(locked);
    if (!user || !user.passwordHash || !ok) {
      await this.audit.log({ action: 'auth.login.failed', companyId, userId: user?.id, after: { email } });
      await this.registerFailure(normalized, companyId, user?.id);
      throw AuthErrors.invalidCredentials();
    }
    await this.redis.del(this.failKey(normalized));
    const allRoles = !!this.config.get('AUTH_PASSWORD_LOGIN_ALL_ROLES');
    return this.sessionFor(await this.authorize(user.id, companyId, 'auth.login', { adminOnly: !allRoles }), meta);
  }

  /** The lock of an e-mail: when it ends, or null when it is not locked (the users list). */
  async lockedUntil(email: string): Promise<Date | null> {
    const left = await this.lockSecondsLeft(email.trim().toLowerCase());
    return left > 0 ? new Date(Date.now() + left * 1000) : null;
  }

  /** An administrator lets the e-mail try again. */
  async unlock(email: string): Promise<void> {
    const key = email.trim().toLowerCase();
    await this.redis.del(this.failKey(key), this.lockKey(key));
  }

  private failKey = (email: string) => `login-fail:${sha256(email)}`;
  private lockKey = (email: string) => `login-lock:${sha256(email)}`;

  private async lockSecondsLeft(email: string): Promise<number> {
    const ttl = await this.redis.ttl(this.lockKey(email));
    return ttl > 0 ? ttl : 0;
  }

  /** Counts a failed attempt for the e-mail (known or not); at the limit the e-mail is locked. */
  private async registerFailure(email: string, companyId: string, userId: string | undefined) {
    const maxAttempts = await this.companySetting(companyId, 'auth.lockout.maxAttempts');
    const minutes = await this.companySetting(companyId, 'auth.lockout.minutes');
    const key = this.failKey(email);
    const attempts = await this.redis.incr(key);
    if (attempts === 1) await this.redis.expire(key, minutes * 60);
    if (attempts < maxAttempts) return;
    await this.redis.set(this.lockKey(email), '1', 'EX', minutes * 60);
    await this.redis.del(key);
    await this.audit.log({ action: 'auth.login.locked', companyId, userId, after: { email, minutes } });
    throw AuthErrors.accountLocked(minutes * 60);
  }

  /**
   * Validates the Google account and returns who it maps to; the session is opened later in /google/exchange.
   * Any verified Google account may ask for access: a new person gets a PENDING membership until an administrator enables them (HU-BC-14).
   */
  async loginGoogle(slug: string, g: GoogleUser): Promise<JwtUser> {
    const companyId = await this.companies.idBySlug(slug);
    if (!g.email || !g.emailVerified) throw AuthErrors.noAccess();
    const hd = this.config.get('GOOGLE_ALLOWED_HD');
    if (hd && g.hd !== hd) throw AuthErrors.noAccess();

    const found =
      (await this.prisma.user.findUnique({ where: { googleSub: g.sub } })) ??
      (await this.prisma.user.findUnique({ where: { email: g.email } }));
    // the e-mail belongs to a person already tied to a different Google identity: never merge them
    if (found?.googleSub && found.googleSub !== g.sub) throw AuthErrors.noAccess();
    if (found && found.status !== RecordStatus.ACTIVE) throw AuthErrors.accountDisabled();
    const user = found ?? (await this.createGoogleUser(g));

    const membership = await this.prisma.membership.findUnique({ where: { companyId_userId: { companyId, userId: user.id } } });
    if (!membership) {
      await this.requestAccess(companyId, user.id);
      throw AuthErrors.accessPending();
    }
    if (membership.status === 'PENDING') throw AuthErrors.accessPending();
    if (membership.status === 'REJECTED') throw AuthErrors.accessRejected();
    if (membership.status !== 'ACTIVE') throw AuthErrors.accountDisabled();
    if (!membership.roleId) throw AuthErrors.noAccess(); // an active membership without a role gets no session

    // first successful sign-in: tie the Google identity (this also bootstraps the seeded administrator by e-mail)
    if (!user.googleSub || !user.avatarUrl) {
      await this.prisma.user.update({
        where: { id: user.id },
        data: { googleSub: user.googleSub ?? g.sub, avatarUrl: user.avatarUrl ?? g.avatarUrl },
      });
    }
    return this.authorize(user.id, companyId, 'auth.login.google');
  }

  private async createGoogleUser(g: GoogleUser) {
    try {
      return await this.prisma.user.create({ data: { email: g.email, name: g.name.trim() || g.email, avatarUrl: g.avatarUrl, googleSub: g.sub } });
    } catch (error) {
      // two callbacks of the same person at once: the second finds the first one's user
      const again = await this.prisma.user.findUnique({ where: { email: g.email } });
      if (again) return again;
      throw error;
    }
  }

  /** Creates the PENDING membership of a person who has none here, within the company's cap of waiting requests. */
  private async requestAccess(companyId: string, userId: string) {
    const max = await this.companySetting(companyId, 'auth.pendingRequestsMax');
    if ((await this.prisma.membership.count({ where: { companyId, status: 'PENDING' } })) >= max) throw AuthErrors.tooManyPending();
    try {
      // the request and its audit entry commit together
      await this.prisma.$transaction(async (tx) => {
        const membership = await tx.membership.create({ data: { companyId, userId, roleId: null, status: 'PENDING', requestedAt: new Date() } });
        await this.audit.log({ action: 'auth.access.request', entity: 'Membership', entityId: membership.id, companyId, userId }, tx);
      });
    } catch (error) {
      // the same person asked twice at once: one request is enough
      if ((error as { code?: unknown })?.code !== 'P2002') throw error;
    }
  }

  /** A company setting read without a signed-in user (the sign-in screen has no company context yet). */
  private async companySetting<K extends 'auth.pendingRequestsMax' | 'auth.lockout.maxAttempts' | 'auth.lockout.minutes'>(companyId: string, key: K) {
    const row = await this.prisma.companySetting.findUnique({ where: { companyId_key: { companyId, key } }, select: { value: true } });
    return settingOrDefault(key, row?.value);
  }

  /** One-time code (60 s) to hand the Google session from the API domain over to the ERP's. */
  async createGoogleCode(user: JwtUser): Promise<string> {
    const code = randomToken(24);
    await this.redis.set(`gauth:${sha256(code)}`, JSON.stringify(user), 'EX', 60);
    return code;
  }

  async exchangeGoogleCode(code: string, slug: string, meta: ClientMeta) {
    const raw = await this.redis.getdel(`gauth:${sha256(code)}`);
    if (!raw) throw new UnauthorizedException({ code: 'INVALID_CODE', message: 'The sign-in link expired. Try again.' });
    const user = JSON.parse(raw) as JwtUser;
    if (user.cid !== (await this.companies.idBySlug(slug))) throw AuthErrors.noAccess();
    return this.sessionFor(user, meta);
  }

  async refresh(raw: string | undefined, slug: string, meta: ClientMeta) {
    const companyId = await this.companies.idBySlug(slug);
    const rotated = await this.tokens.rotate(raw, companyId, meta);
    return { ...rotated, user: await this.publicUser(rotated.user.sub) };
  }

  logout(raw: string | undefined) {
    return this.tokens.revoke(raw);
  }

  private async authorize(userId: string, companyId: string, action: string, options: { adminOnly?: boolean } = {}): Promise<JwtUser> {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId } });
    if (user.status !== RecordStatus.ACTIVE) throw AuthErrors.accountDisabled();
    const membership = await this.prisma.membership.findUnique({
      where: { companyId_userId: { companyId, userId } },
    });
    if (!membership) throw AuthErrors.noAccess();
    if (membership.status === 'PENDING') throw AuthErrors.accessPending();
    if (membership.status === 'REJECTED') throw AuthErrors.accessRejected();
    if (membership.status !== RecordStatus.ACTIVE) throw AuthErrors.accountDisabled();

    if (options.adminOnly && !(await isAdminMembership(this.prisma, membership.id))) {
      await this.audit.log({ action: 'auth.login.failed', companyId, userId, after: { reason: 'PASSWORD_LOGIN_ADMIN_ONLY' } });
      throw AuthErrors.passwordAdminOnly();
    }
    await this.prisma.user.update({ where: { id: userId }, data: { lastLoginAt: new Date() } });
    await this.audit.log({ action, companyId, userId });
    return { sub: userId, cid: companyId, mid: membership.id };
  }

  private async sessionFor(user: JwtUser, meta: ClientMeta) {
    const issued = await this.tokens.issue(user, meta);
    return { ...issued, user: await this.publicUser(user.sub) };
  }

  private publicUser(id: string) {
    return this.prisma.user.findUniqueOrThrow({
      where: { id },
      select: { id: true, email: true, name: true, avatarUrl: true },
    });
  }
}
