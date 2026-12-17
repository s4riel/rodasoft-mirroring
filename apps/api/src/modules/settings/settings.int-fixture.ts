/**
 * Shared setup of the Settings integration specs (HU-CFG-01…04) against the real Postgres: one company with two branches, an
 * administrator, a manager who manages users but is not an administrator, and the Settings services built for one caller at a time.
 */
import { PrismaClient } from '@prisma/client';
import { ALL_PERMISSIONS, PERMISSIONS } from '@rodasoft/domain';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AuditService } from '../../common/audit/audit.service';
import { OutboxService } from '../../common/outbox/outbox.service';
import type { PrismaService } from '../../common/prisma/prisma.service';
import { tenantExtension } from '../../common/prisma/tenant.extension';
import { SettingsService } from '../../common/settings/settings.service';
import { SecretsService } from '../../common/security/secrets.service';
import { StorageService } from '../../common/storage/storage.service';
import { FiscalSettingsService } from '../invoicing/fiscal-settings.service';
import { MembershipService } from '../access/membership.service';
import { AuthService } from '../auth/auth.service';
import { TokensService } from '../auth/tokens.service';
import { FakeRedis } from '../../common/redis/fake-redis.testing';
import { BranchesService } from './branches/branches.service';
import { CompanyService } from './company/company.service';
import { BackupStorage } from './backups/backup-storage';
import { BackupsService } from './backups/backups.service';
import { IntegrationsService } from './integrations/integrations.service';
import { NumberingService } from './numbering/numbering.service';
import { OverviewService } from './overview/overview.service';
import { ParametersService } from './parameters/parameters.service';
import { RolesService } from './roles/roles.service';
import { UsersService } from './users/users.service';

/** A test key (32 bytes, base64): the mail credentials are sealed with it. */
export const SECRETS_KEY = Buffer.alloc(32, 7).toString('base64');

export interface Caller {
  userId: string;
  membershipId: string;
}

export { codeOf } from '../sales/pos/pos.int-fixture';

export function createSettingsFixture(prefix: string) {
  const run = randomUUID().slice(0, 8);
  let current = '';
  class TestPrisma extends PrismaClient {
    readonly tenant = this.$extends(tenantExtension(() => current));
  }
  const base = new TestPrisma();
  const prisma = base as unknown as PrismaService;
  const storageDir = mkdtempSync(join(tmpdir(), 'rodasoft-logo-'));
  const backupsDir = mkdtempSync(join(tmpdir(), 'rodasoft-backups-'));
  const state = {
    run,
    base,
    companyId: '',
    otherCompanyId: '',
    headOfficeId: '',
    annexId: '',
    adminRoleId: '',
    managerRoleId: '',
    viewerRoleId: '',
    admin: { userId: '', membershipId: '' } as Caller,
    manager: { userId: '', membershipId: '' } as Caller,
  };
  const userIds: string[] = [];
  const redis = new FakeRedis();
  const values: Record<string, unknown> = { ERP_PUBLIC_URL: 'http://{company}.erp.test', JWT_ACCESS_TTL: '15m', JWT_REFRESH_TTL_DAYS: 7 };
  const config = { get: (key: string) => values[key] } as never;
  const secrets = new SecretsService({ get: (key: string) => (key === 'SECRETS_KEY' ? SECRETS_KEY : undefined) } as never);
  const backupStorage = new BackupStorage({ get: (key: string) => (key === 'BACKUP_STORAGE' ? 'local' : key === 'BACKUP_LOCAL_DIR' ? backupsDir : undefined) } as never);
  const storage = new StorageService({ get: (key: string) => (key === 'STORAGE_LOCAL_DIR' ? storageDir : 'local') } as never);

  /** The Settings services as one caller sees them. */
  function settings(caller: Caller = state.admin) {
    const cls = { get: (k: string) => (k === 'companyId' ? current : k === 'membershipId' ? caller.membershipId : k === 'userId' ? caller.userId : null) } as never;
    const audit = new AuditService(prisma, cls);
    const outbox = new OutboxService(prisma, cls);
    const values = new SettingsService(prisma);
    const access = new MembershipService(prisma);
    const tokens = new TokensService(prisma, { signAsync: async () => 'jwt' } as never, config, audit);
    const auth = new AuthService(prisma, tokens, { idBySlug: async () => current } as never, audit, config, redis as never);
    return {
      company: new CompanyService(prisma, cls, audit, storage),
      branches: new BranchesService(prisma, cls, audit),
      users: new UsersService(prisma, cls, audit, access, tokens, auth),
      tokens,
      auth,
      roles: new RolesService(prisma, cls, audit, access),
      numbering: new NumberingService(prisma, cls, audit),
      parameters: new ParametersService(prisma, cls, audit),
      overview: new OverviewService(prisma, cls, values),
      integrations: new IntegrationsService(prisma, cls, audit, outbox, secrets, new FiscalSettingsService(prisma, cls, audit, secrets, values)),
      backups: new BackupsService(prisma, cls, audit, outbox, backupStorage),
      values,
    };
  }

  function useCompany(id: string) {
    current = id;
  }

  async function newUser(label: string, passwordHash: string | null = null) {
    const user = await base.user.create({ data: { email: `${prefix}-${label}-${run}@test.local`, name: `${label} ${prefix}`, passwordHash } });
    userIds.push(user.id);
    return user;
  }

  async function newMember(label: string, roleId: string, companyId = state.companyId): Promise<Caller & { email: string }> {
    const user = await newUser(label, 'x');
    const membership = await base.membership.create({ data: { companyId, userId: user.id, roleId, allBranches: true } });
    return { userId: user.id, membershipId: membership.id, email: user.email };
  }

  async function newRole(companyId: string, key: string, name: string, permissions: string[], isSystem = true) {
    const role = await base.role.create({ data: { companyId, key, name, isSystem } });
    await base.rolePermission.createMany({ data: permissions.map((permissionKey) => ({ roleId: role.id, permissionKey })) });
    return role.id;
  }

  async function setup() {
    const company = await base.company.create({ data: { slug: `${prefix}-${run}`, legalName: `Legal ${prefix}`, tradeName: `Trade ${prefix}`, nit: `${Date.now()}`.slice(-10) } });
    const other = await base.company.create({ data: { slug: `${prefix}2-${run}`, legalName: `Legal ${prefix}2`, tradeName: `Trade ${prefix}2`, nit: `${Date.now() + 1}`.slice(-10) } });
    state.companyId = company.id;
    state.otherCompanyId = other.id;
    current = company.id;
    state.headOfficeId = (await base.branch.create({ data: { companyId: company.id, code: 0, name: 'Casa matriz', shortCode: 'CM' } })).id;
    state.annexId = (await base.branch.create({ data: { companyId: company.id, code: 1, name: 'Sucursal Norte', shortCode: 'SN' } })).id;
    for (const key of ALL_PERMISSIONS) {
      await base.permission.upsert({ where: { key }, update: {}, create: { key, description: PERMISSIONS[key], module: key.split('.')[0] as string } });
    }
    state.adminRoleId = await newRole(company.id, 'admin', 'Administrador', ['settings.users.manage', 'settings.roles.manage', 'settings.users.view', 'settings.company.view']);
    state.managerRoleId = await newRole(company.id, 'manager', 'Encargado', ['settings.users.manage', 'settings.users.view', 'settings.company.view']);
    state.viewerRoleId = await newRole(company.id, 'viewer', 'Consulta', ['settings.company.view']);
    state.admin = await newMember('admin', state.adminRoleId);
    state.manager = await newMember('manager', state.managerRoleId);
  }

  /** Back to the starting people: the admin and the manager, no other membership, no mail. */
  async function clean() {
    current = state.companyId;
    const keep = [state.admin.membershipId, state.manager.membershipId];
    await base.membershipBranch.deleteMany({ where: { membership: { companyId: state.companyId } } });
    await base.membership.deleteMany({ where: { companyId: state.companyId, id: { notIn: keep } } });
    await base.membership.updateMany({ where: { id: { in: keep } }, data: { status: 'ACTIVE', roleId: undefined } });
    await base.membership.update({ where: { id: state.admin.membershipId }, data: { roleId: state.adminRoleId, allBranches: true } });
    await base.role.deleteMany({ where: { companyId: state.companyId, isSystem: false } });
    await base.rolePermission.deleteMany({ where: { roleId: state.adminRoleId } });
    await base.rolePermission.createMany({ data: ['settings.users.manage', 'settings.roles.manage', 'settings.users.view', 'settings.company.view'].map((permissionKey) => ({ roleId: state.adminRoleId, permissionKey })) });
    // the series of a branch go before the branch they belong to
    await base.documentSequence.deleteMany({ where: { companyId: state.companyId } });
    await base.branch.deleteMany({ where: { companyId: state.companyId, code: { notIn: [0, 1] } } });
    await base.branch.updateMany({ where: { companyId: state.companyId }, data: { status: 'ACTIVE' } });
    await base.branch.update({ where: { id: state.headOfficeId }, data: { shortCode: 'CM' } });
    await base.branch.update({ where: { id: state.annexId }, data: { shortCode: 'SN' } });
    await base.companySetting.deleteMany({ where: { companyId: state.companyId } });
    await base.siatSettings.deleteMany({ where: { companyId: state.companyId } });
    await base.mailSettings.deleteMany({ where: { companyId: { in: [state.companyId, state.otherCompanyId] } } });
    await base.exchangeRate.deleteMany({ where: { companyId: state.companyId } });
    await base.company.update({ where: { id: state.companyId }, data: { phone: null, email: null, address: null, logoKey: null } });
    await base.outboxEvent.deleteMany({ where: { companyId: state.companyId } });
    await base.auditLog.deleteMany({ where: { companyId: state.companyId } });
  }

  async function teardown() {
    const companies = [state.companyId, state.otherCompanyId];
    await clean();
    await base.cashShift.deleteMany({ where: { companyId: { in: companies } } });
    await base.cashRegister.deleteMany({ where: { companyId: { in: companies } } });
    await base.siatPointOfSale.deleteMany({ where: { companyId: { in: companies } } });
    await base.membershipBranch.deleteMany({ where: { membership: { companyId: { in: companies } } } });
    await base.membership.deleteMany({ where: { companyId: { in: companies } } });
    await base.rolePermission.deleteMany({ where: { role: { companyId: { in: companies } } } });
    await base.role.deleteMany({ where: { companyId: { in: companies } } });
    await base.branch.deleteMany({ where: { companyId: { in: companies } } });
    await base.auditLog.deleteMany({ where: { companyId: { in: companies } } });
    await base.company.deleteMany({ where: { id: { in: companies } } });
    await base.user.deleteMany({ where: { id: { in: userIds } } });
    rmSync(storageDir, { recursive: true, force: true });
    rmSync(backupsDir, { recursive: true, force: true });
    await base.$disconnect();
  }

  return { state, redis, backupsDir, setup, teardown, clean, settings, useCompany, newUser, newMember, newRole, prisma, secrets };
}
