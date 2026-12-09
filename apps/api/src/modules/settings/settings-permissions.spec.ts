import { Reflector } from '@nestjs/core';
import { DEFAULT_ROLES, type Permission } from '@rodasoft/domain';
import { IS_PUBLIC } from '../auth/decorators';
import { REQUIRED_ANY_PERMISSIONS, REQUIRED_PERMISSIONS } from '../access/require-permissions.decorator';
import { BackupsController } from './backups/backups.controller';
import { BranchesController } from './branches/branches.controller';
import { CompanyController } from './company/company.controller';
import { IntegrationsController } from './integrations/integrations.controller';
import { NumberingController } from './numbering/numbering.controller';
import { OverviewController } from './overview/overview.controller';
import { ParametersController } from './parameters/parameters.controller';
import { RolesController } from './roles/roles.controller';
import { TaxesController } from './taxes/taxes.controller';
import { InvitationsController } from './users/invitations.controller';
import { UsersController } from './users/users.controller';

type Controller = new (...args: never[]) => unknown;

/** What each route of Settings asks for (HU-CFG-01…04). */
describe('Settings permissions', () => {
  const reflector = new Reflector();
  const handler = (controller: Controller, method: string) => (controller.prototype as Record<string, () => unknown>)[method] as () => unknown;
  const all = (controller: Controller, method: string) => reflector.get<Permission[]>(REQUIRED_PERMISSIONS, handler(controller, method));
  const any = (controller: Controller, method: string) => reflector.get<Permission[]>(REQUIRED_ANY_PERMISSIONS, handler(controller, method));
  const methodsOf = (controller: Controller) => Object.getOwnPropertyNames(controller.prototype).filter((name) => name !== 'constructor');

  it.each([
    [CompanyController, 'get', 'settings.company.view'],
    [CompanyController, 'logo', 'settings.company.view'],
    [CompanyController, 'update', 'settings.company.edit'],
    [CompanyController, 'setLogo', 'settings.company.edit'],
    [BranchesController, 'list', 'settings.branches.manage'],
    [BranchesController, 'create', 'settings.branches.manage'],
    [BranchesController, 'update', 'settings.branches.manage'],
    [BranchesController, 'deactivate', 'settings.branches.manage'],
    [BranchesController, 'reactivate', 'settings.branches.manage'],
    [UsersController, 'list', 'settings.users.view'],
    [UsersController, 'invite', 'settings.users.manage'],
    [UsersController, 'resend', 'settings.users.manage'],
    [UsersController, 'update', 'settings.users.manage'],
    [UsersController, 'deactivate', 'settings.users.manage'],
    [UsersController, 'reactivate', 'settings.users.manage'],
    [RolesController, 'catalog', 'settings.roles.manage'],
    [RolesController, 'create', 'settings.roles.manage'],
    [RolesController, 'update', 'settings.roles.manage'],
    [RolesController, 'setPermissions', 'settings.roles.manage'],
    [RolesController, 'remove', 'settings.roles.manage'],
    [TaxesController, 'info', 'settings.taxes.manage'],
    [TaxesController, 'list', 'settings.taxes.manage'],
    [TaxesController, 'effective', 'settings.taxes.manage'],
    [TaxesController, 'set', 'settings.taxes.manage'],
    [NumberingController, 'list', 'settings.numbering.manage'],
    [NumberingController, 'update', 'settings.numbering.manage'],
    [ParametersController, 'list', 'settings.company.edit'],
    [ParametersController, 'update', 'settings.company.edit'],
    [OverviewController, 'get', 'settings.company.view'],
    [IntegrationsController, 'summary', 'settings.integrations.manage'],
    [IntegrationsController, 'saveMail', 'settings.integrations.manage'],
    [IntegrationsController, 'disableMail', 'settings.integrations.manage'],
    [IntegrationsController, 'testMail', 'settings.integrations.manage'],
    [BackupsController, 'summary', 'settings.backups.view'],
    [BackupsController, 'run', 'settings.backups.manage'],
    [BackupsController, 'download', 'settings.backups.manage'],
    [BackupsController, 'file', 'settings.backups.manage'],
  ] as [Controller, string, Permission][])('%p.%s needs %s', (controller, method, permission) => {
    expect(all(controller, method)).toEqual([permission]);
  });

  it('listing the roles is also open to whoever views or manages users, who picks a role when inviting', () => {
    expect(any(RolesController, 'list')).toEqual(['settings.roles.manage', 'settings.users.view', 'settings.users.manage']);
  });

  it('every route of the module asks for a permission, except the two public invitation calls', () => {
    for (const controller of [CompanyController, BranchesController, UsersController, RolesController, TaxesController, NumberingController, ParametersController, OverviewController, IntegrationsController, BackupsController]) {
      for (const method of methodsOf(controller)) {
        expect(all(controller, method)?.length || any(controller, method)?.length).toBeTruthy();
      }
    }
    expect(Reflect.getMetadata(IS_PUBLIC, InvitationsController)).toBe(true);
  });

  it('the backup file holds every company: management sees the list, only the administrator runs and downloads', () => {
    expect(DEFAULT_ROLES['admin']?.permissions).toEqual(expect.arrayContaining(['settings.backups.view', 'settings.backups.manage']));
    expect(DEFAULT_ROLES['management']?.permissions).toContain('settings.backups.view');
    expect(DEFAULT_ROLES['management']?.permissions).not.toContain('settings.backups.manage');
  });

  it('only the administrator can edit roles by default, and the manager of the company can run every other screen', () => {
    expect(DEFAULT_ROLES['admin']?.permissions).toContain('settings.roles.manage');
    expect(DEFAULT_ROLES['management']?.permissions).not.toContain('settings.roles.manage');
    for (const permission of ['settings.users.manage', 'settings.branches.manage', 'settings.taxes.manage', 'settings.numbering.manage', 'settings.integrations.manage', 'settings.company.edit']) {
      expect(DEFAULT_ROLES['management']?.permissions).toContain(permission);
    }
    for (const role of ['cashier', 'seller', 'warehouse', 'accountant']) {
      expect(DEFAULT_ROLES[role]?.permissions.filter((p) => p.startsWith('settings.')) ?? []).toEqual([]);
    }
  });
});
