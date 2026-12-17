/**
 * Shared setup of the CRM integration specs (HU-CRM-01…12) against the real Postgres. It reuses the two companies, the products and the
 * users of the POS fixture, adds the CRM permissions to the roles of the callers and builds the CRM services for one caller at a time.
 */
import { randomUUID } from 'node:crypto';
import { AuditService } from '../../common/audit/audit.service';
import type { PrismaService } from '../../common/prisma/prisma.service';
import { SettingsService } from '../../common/settings/settings.service';
import { SiatGatewayFactory } from '../../common/siat/siat-gateway.factory';
import { StorageService } from '../../common/storage/storage.service';
import { CustomersService } from '../sales/customers/customers.service';
import { createPosFixture, type Caller } from '../sales/pos/pos.int-fixture';
import { ActivitiesService } from './activities/activities.service';
import { ContactsService } from './contacts/contacts.service';
import { CreditService } from './credit/credit.service';
import { CrmVisibilityService } from './crm-visibility.service';
import { CrmCustomersService } from './customers/crm-customers.service';
import { CustomerDocumentsService } from './customers/customer-documents.service';
import { CustomerOverviewService } from './customers/customer-overview.service';
import { CustomersExportService } from './customers/customers-export.service';
import { CustomersImportService } from './customers/customers-import.service';
import { CrmOptionsService } from './options/crm-options.service';
import { OpportunitiesExportService } from './opportunities/opportunities-export.service';
import { OpportunitiesService } from './opportunities/opportunities.service';
import { SegmentsExportService } from './segments/segments-export.service';
import { SegmentsService } from './segments/segments.service';

/** The CRM permissions of a manager (the credit permission included) and of a seller. */
export const MANAGER_PERMISSIONS = [
  'crm.customers.view',
  'crm.customers.manage',
  'crm.customers.import',
  'crm.customers.view-all',
  'crm.credit.approve',
  'crm.opportunities.view',
  'crm.opportunities.manage',
  'crm.activities.manage',
  'crm.activities.view-all',
  'crm.segments.manage',
];
export const SELLER_PERMISSIONS = ['crm.customers.view', 'crm.customers.manage', 'crm.opportunities.view', 'crm.opportunities.manage', 'crm.activities.manage'];

/** Valid domestic NITs of the simulated SIN, and one it does not know (prefix 999). */
export const KNOWN_NIT = '1020304110';
export const UNKNOWN_NIT = '9991234567';

export function createCrmFixture(prefix: string) {
  const pos = createPosFixture(prefix);
  const { state } = pos;
  const prisma = state.base as unknown as PrismaService;
  const settings = new SettingsService(prisma);
  const storage = new StorageService({ get: (key: string) => (key === 'STORAGE_LOCAL_DIR' ? pos.storageDir : 'local') } as never);

  /** The CRM services as one caller sees them, in the current company, holding the given permissions. */
  function crm(caller: Caller, permissions: string[] = MANAGER_PERMISSIONS, companyId: string = state.companyId) {
    pos.useCompany(companyId);
    const cls = { get: (k: string) => (k === 'companyId' ? companyId : k === 'membershipId' ? caller.membershipId : k === 'userId' ? caller.userId : null) } as never;
    const membership = { permissions: async () => new Set<string>(permissions), operableBranchIds: async () => null } as never;
    const audit = new AuditService(prisma, cls);
    const gateways = new SiatGatewayFactory(prisma, settings, cls);
    const visibility = new CrmVisibilityService(cls, membership, settings);
    const options = new CrmOptionsService(prisma, settings, visibility);
    const salesCustomers = new CustomersService(prisma, cls, audit);
    const customers = new CrmCustomersService(prisma, cls, audit, settings, gateways, visibility, salesCustomers, options);
    const credit = new CreditService(prisma, cls, audit, visibility, salesCustomers, customers);
    const opportunities = new OpportunitiesService(prisma, cls, audit, settings, visibility, options);
    const segments = new SegmentsService(prisma, cls, audit, visibility, options);
    return {
      options,
      visibility,
      salesCustomers,
      customers,
      overview: new CustomerOverviewService(prisma, salesCustomers, customers),
      documents: new CustomerDocumentsService(prisma, cls, audit, storage, customers),
      contacts: new ContactsService(prisma, audit, customers),
      credit,
      exporter: new CustomersExportService(audit, customers, credit),
      importer: new CustomersImportService(prisma, cls, audit, options),
      opportunities,
      opportunitiesExport: new OpportunitiesExportService(audit, opportunities),
      activities: new ActivitiesService(prisma, cls, audit, visibility, options),
      segments,
      segmentsExport: new SegmentsExportService(audit, segments),
    };
  }

  /** A member of the company whose role holds the permissions, so it counts as a seller for the assignments. */
  async function newSeller(label: string, permissions: string[] = SELLER_PERMISSIONS, companyId: string = state.companyId): Promise<Caller> {
    const caller = await pos.newMember(label, companyId);
    await grantRole(caller, permissions);
    return caller;
  }

  /** Stores the permissions on the role of a member, so the sellers query counts it. */
  async function grantRole(caller: Caller, permissions: string[]): Promise<void> {
    const membership = await state.base.membership.findUniqueOrThrow({ where: { id: caller.membershipId } });
    for (const key of permissions) {
      // suites run in parallel against one database: the catalog row is created once, whoever gets there first
      await state.base.permission.createMany({ data: [{ key, description: key, module: 'crm' }], skipDuplicates: true });
      await state.base.rolePermission.create({ data: { roleId: membership.roleId!, permissionKey: key } });
    }
  }

  async function setup() {
    await pos.setup();
    // the cashier of the POS fixture plays the manager here: a member of the company who may own customers and opportunities
    await grantRole(state.cashier, MANAGER_PERMISSIONS);
    await grantRole(state.other, MANAGER_PERMISSIONS);
  }

  async function cleanCustomers() {
    const companies = [state.companyId, state.otherCompanyId];
    await state.base.crmActivity.deleteMany({ where: { companyId: { in: companies } } });
    await state.base.opportunity.deleteMany({ where: { companyId: { in: companies } } });
    await state.base.customerSegment.deleteMany({ where: { companyId: { in: companies } } });
    await state.base.customerDocument.deleteMany({ where: { companyId: { in: companies } } });
    await state.base.customerContact.deleteMany({ where: { companyId: { in: companies } } });
    await state.base.quote.deleteMany({ where: { companyId: { in: companies } } });
    await state.base.saleReturn.deleteMany({ where: { companyId: { in: companies } } });
    await state.base.approvalRequest.deleteMany({ where: { companyId: { in: companies } } });
    await state.base.invoiceDocument.deleteMany({ where: { companyId: { in: companies } } });
    await state.base.invoice.deleteMany({ where: { companyId: { in: companies } } });
    await state.base.simulatedSiatRecord.deleteMany({ where: { companyId: { in: companies } } });
    await state.base.sale.deleteMany({ where: { companyId: { in: companies } } });
    await state.base.customer.deleteMany({ where: { companyId: { in: companies } } });
    await state.base.cashMovement.deleteMany({ where: { companyId: { in: companies } } });
    await state.base.outboxEvent.deleteMany({ where: { companyId: { in: companies } } });
    await state.base.auditLog.deleteMany({ where: { companyId: { in: companies } } });
    await state.base.documentSequence.deleteMany({ where: { companyId: { in: companies }, key: { in: ['CUSTOMER', 'OPPORTUNITY', 'SEGMENT'] } } });
    await state.base.companySetting.deleteMany({ where: { companyId: { in: companies }, key: { startsWith: 'crm.' } } });
  }

  async function teardown() {
    await cleanCustomers();
    const companies = [state.companyId, state.otherCompanyId];
    await state.base.customerSector.deleteMany({ where: { companyId: { in: companies } } });
    await state.base.rolePermission.deleteMany({ where: { role: { companyId: { in: companies } } } });
    await pos.teardown();
  }

  async function sector(name: string, companyId: string = state.companyId) {
    return state.base.customerSector.create({ data: { companyId, name: `${name}-${randomUUID().slice(0, 4)}` } });
  }

  /** A customer written straight to the table (the trigger assigns its code). */
  function newCustomer(data: Partial<Parameters<typeof state.base.customer.create>[0]['data']> & { name: string }, companyId: string = state.companyId) {
    const unique = randomUUID().replace(/\D/g, '').padEnd(10, '1').slice(0, 10);
    return state.base.customer.create({
      data: { companyId, documentType: 5, documentNumber: unique, ...data } as Parameters<typeof state.base.customer.create>[0]['data'],
    });
  }

  return { ...pos, state, storage, crm, newSeller, setup, teardown, cleanCustomers, sector, newCustomer, prisma, settings };
}
