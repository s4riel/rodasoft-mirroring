import { Reflector } from '@nestjs/core';
import { DEFAULT_ROLES, type Permission } from '@rodasoft/domain';
import { REQUIRED_ANY_PERMISSIONS, REQUIRED_PERMISSIONS } from '../access/require-permissions.decorator';
import { ActivitiesController } from './activities/activities.controller';
import { CrmCustomersController } from './customers/crm-customers.controller';
import { OpportunitiesController } from './opportunities/opportunities.controller';
import { CrmOptionsController } from './options/crm-options.controller';
import { SegmentsController } from './segments/segments.controller';

type Controller = new (...args: never[]) => unknown;

/** What each route of the CRM asks for (HU-CRM-01…12). */
describe('CRM permissions', () => {
  const reflector = new Reflector();
  const handler = (controller: Controller, method: string) => (controller.prototype as Record<string, () => unknown>)[method] as () => unknown;
  const required = (controller: Controller, method: string) => reflector.getAllAndOverride<Permission[]>(REQUIRED_PERMISSIONS, [handler(controller, method), controller]);
  const methodsOf = (controller: Controller) =>
    Object.getOwnPropertyNames(controller.prototype).filter((name) => name !== 'constructor' && !['file', 'stored'].includes(name));

  it.each(['list', 'export', 'get', 'overviewOf', 'history', 'downloadFile', 'listContacts'])('CrmCustomersController.%s needs crm.customers.view', (method) => {
    expect(required(CrmCustomersController, method)).toEqual(['crm.customers.view']);
  });

  it.each(['create', 'update', 'deactivate', 'reactivate', 'uploadFile', 'removeFile', 'createContact', 'updateContact', 'setPrimaryContact', 'removeContact', 'credits', 'exportCredits'])(
    'CrmCustomersController.%s needs crm.customers.manage',
    (method) => {
      expect(required(CrmCustomersController, method)).toEqual(['crm.customers.manage']);
    },
  );

  it('only Management sets the credit conditions', () => {
    expect(required(CrmCustomersController, 'setCredit')).toEqual(['crm.credit.approve']);
  });

  it.each(['importTemplate', 'importPreview', 'importErrorReport'])('CrmCustomersController.%s needs crm.customers.import', (method) => {
    expect(required(CrmCustomersController, method)).toEqual(['crm.customers.import']);
  });

  it('committing an import needs the import and the manage permissions', () => {
    expect(required(CrmCustomersController, 'importCommit')).toEqual(['crm.customers.import', 'crm.customers.manage']);
  });

  it.each(['board', 'export', 'get'])('OpportunitiesController.%s needs crm.opportunities.view', (method) => {
    expect(required(OpportunitiesController, method)).toEqual(['crm.opportunities.view']);
  });

  it.each(['create', 'update', 'changeStage', 'reopen'])('OpportunitiesController.%s needs crm.opportunities.manage', (method) => {
    expect(required(OpportunitiesController, method)).toEqual(['crm.opportunities.manage']);
  });

  it('every route of the activities needs crm.activities.manage and of the segments crm.segments.manage', () => {
    for (const method of methodsOf(ActivitiesController)) expect(required(ActivitiesController, method)).toEqual(['crm.activities.manage']);
    for (const method of methodsOf(SegmentsController)) expect(required(SegmentsController, method)).toEqual(['crm.segments.manage']);
  });

  it('every route of the CRM has a permission', () => {
    for (const controller of [CrmCustomersController, OpportunitiesController, ActivitiesController, SegmentsController]) {
      for (const method of methodsOf(controller)) expect(required(controller, method)).toBeDefined();
    }
    const any = reflector.get<Permission[]>(REQUIRED_ANY_PERMISSIONS, handler(CrmOptionsController, 'get'));
    expect(any).toEqual(expect.arrayContaining(['crm.customers.view', 'crm.segments.manage']));
  });

  describe('the roles', () => {
    const seller = DEFAULT_ROLES['seller']?.permissions ?? [];
    const cashier = DEFAULT_ROLES['cashier']?.permissions ?? [];
    const management = DEFAULT_ROLES['management']?.permissions ?? [];

    it('a seller manages customers, opportunities and their own follow-up, but not credit, import, segments or other sellers', () => {
      expect(seller).toEqual(expect.arrayContaining(['crm.customers.view', 'crm.customers.manage', 'crm.opportunities.manage', 'crm.activities.manage']));
      for (const denied of ['crm.credit.approve', 'crm.customers.import', 'crm.segments.manage', 'crm.customers.view-all', 'crm.activities.view-all'] as Permission[]) {
        expect(seller).not.toContain(denied);
      }
    });

    it('a cashier only reads customers', () => {
      expect(cashier).toContain('crm.customers.view');
      for (const denied of ['crm.customers.manage', 'crm.opportunities.view', 'crm.activities.manage', 'crm.credit.approve'] as Permission[]) {
        expect(cashier).not.toContain(denied);
      }
    });

    it('Management has every CRM permission', () => {
      expect(management).toEqual(
        expect.arrayContaining([
          'crm.customers.view',
          'crm.customers.manage',
          'crm.customers.view-all',
          'crm.customers.import',
          'crm.credit.approve',
          'crm.opportunities.view',
          'crm.opportunities.manage',
          'crm.activities.manage',
          'crm.activities.view-all',
          'crm.segments.manage',
        ]),
      );
    });
  });
});
