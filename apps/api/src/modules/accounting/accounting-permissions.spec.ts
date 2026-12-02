import { Reflector } from '@nestjs/core';
import { DEFAULT_ROLES, type Permission } from '@rodasoft/domain';
import { REQUIRED_ANY_PERMISSIONS, REQUIRED_PERMISSIONS } from '../access/require-permissions.decorator';
import { AccountsController } from './accounts/accounts.controller';
import { FiscalYearsController } from './fiscal-years/fiscal-years.controller';
import { SetupController } from './setup/setup.controller';

type Controller = new (...args: never[]) => unknown;

/** What each route of the accounting foundations asks for (HU-CON-01, 07, 08, 09). */
describe('Accounting permissions', () => {
  const reflector = new Reflector();
  const handler = (controller: Controller, method: string) => (controller.prototype as Record<string, () => unknown>)[method] as () => unknown;
  const all = (controller: Controller, method: string) => reflector.get<Permission[]>(REQUIRED_PERMISSIONS, handler(controller, method));
  const any = (controller: Controller, method: string) => reflector.get<Permission[]>(REQUIRED_ANY_PERMISSIONS, handler(controller, method));
  const methodsOf = (controller: Controller) => Object.getOwnPropertyNames(controller.prototype).filter((name) => name !== 'constructor' && !['file'].includes(name));

  it.each(['list', 'info', 'get'])('AccountsController.%s needs the accounts view or the entries view', (method) => {
    expect(any(AccountsController, method)).toEqual(['accounting.accounts.view', 'accounting.entries.view']);
  });

  it('exporting the chart needs the accounts view', () => {
    expect(all(AccountsController, 'export')).toEqual(['accounting.accounts.view']);
  });

  it.each(['importTemplate', 'import', 'create', 'update', 'deactivate', 'activate', 'remove'])('AccountsController.%s needs accounting.accounts.manage', (method) => {
    expect(all(AccountsController, method)).toEqual(['accounting.accounts.manage']);
  });

  it.each(['list', 'periods'])('FiscalYearsController.%s needs the settings or the entries view', (method) => {
    expect(any(FiscalYearsController, method)).toEqual(['accounting.settings.manage', 'accounting.entries.view']);
  });

  it('creating a fiscal year needs accounting.settings.manage', () => {
    expect(all(FiscalYearsController, 'create')).toEqual(['accounting.settings.manage']);
  });

  it.each(['listMappings', 'setMapping', 'createCostCenter', 'updateCostCenter', 'removeCostCenter', 'listRates', 'setRate'])('SetupController.%s needs accounting.settings.manage', (method) => {
    expect(all(SetupController, method)).toEqual(['accounting.settings.manage']);
  });

  it('the cost centers and the effective rate can be read by whoever sees the books', () => {
    expect(any(SetupController, 'listCostCenters')).toContain('accounting.entries.view');
    expect(any(SetupController, 'effectiveRate')).toEqual(['accounting.settings.manage', 'accounting.entries.view', 'accounting.accounts.view']);
  });

  it('every route has a permission', () => {
    for (const controller of [AccountsController, FiscalYearsController, SetupController]) {
      for (const method of methodsOf(controller)) expect(all(controller, method) ?? any(controller, method)).toBeDefined();
    }
  });

  it('the accountant and management hold the new permissions; the cashier and the seller none', () => {
    for (const key of ['accounting.accounts.view', 'accounting.accounts.manage', 'accounting.settings.manage'] as const) {
      expect(DEFAULT_ROLES['accountant']?.permissions).toContain(key);
      expect(DEFAULT_ROLES['management']?.permissions).toContain(key);
      expect(DEFAULT_ROLES['cashier']?.permissions).not.toContain(key);
      expect(DEFAULT_ROLES['seller']?.permissions).not.toContain(key);
    }
  });
});
