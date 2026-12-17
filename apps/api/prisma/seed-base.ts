/**
 * Shared seed steps for every environment: permission catalog, and per company its branches, warehouses, SIAT
 * points of sale, system roles and default settings. Idempotent (upsert). Used by `seed.ts` (dev) and
 * `seed-staging.ts` (local staging).
 */
import type { BrandMode, Company, PrismaClient, User } from '@prisma/client';
import { seedAccounting } from './seed-accounting';
import { seedCustomerSectors } from './seed-crm';
import { COMPANY_SETTING_DEFAULTS, DEFAULT_ROLES, deriveShortCode, PERMISSIONS, type Permission } from '@rodasoft/domain';

export interface SeedCompany {
  slug: string;
  legalName: string;
  tradeName: string;
  nit: string;
  brand: BrandMode;
  branches: { code: number; name: string; warehouses: string[] }[];
}

const prefix = (name: string) =>
  name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .split(/\s+/)
    .map((w) => w[0])
    .join('')
    .toUpperCase()
    .slice(0, 3);

/** Permission catalog (source: libs/domain). */
export async function seedPermissions(prisma: PrismaClient): Promise<void> {
  for (const [key, description] of Object.entries(PERMISSIONS)) {
    await prisma.permission.upsert({
      where: { key },
      update: { description, module: key.split('.')[0] },
      create: { key, description, module: key.split('.')[0] },
    });
  }
}

/** Company with its branches, warehouses, points of sale, roles and default settings. */
export async function seedCompany(prisma: PrismaClient, c: SeedCompany): Promise<Company> {
  const company = await prisma.company.upsert({
    where: { slug: c.slug },
    update: { legalName: c.legalName, tradeName: c.tradeName, brand: c.brand },
    create: {
      slug: c.slug,
      legalName: c.legalName,
      tradeName: c.tradeName,
      nit: c.nit,
      brand: c.brand,
      siatSettings: { create: {} },
    },
  });

  // Branches, warehouses and SIAT points of sale (code 0 per branch)
  for (const b of c.branches) {
    // the short code goes inside the numbers of the branch's documents (V-HK-000123)
    const taken = new Set((await prisma.branch.findMany({ where: { companyId: company.id }, select: { shortCode: true } })).flatMap((row) => (row.shortCode ? [row.shortCode] : [])));
    const existing = await prisma.branch.findUnique({ where: { companyId_code: { companyId: company.id, code: b.code } }, select: { shortCode: true } });
    const shortCode = existing?.shortCode ?? deriveShortCode(b.name, b.code, taken);
    const branch = await prisma.branch.upsert({
      where: { companyId_code: { companyId: company.id, code: b.code } },
      update: { name: b.name, shortCode },
      create: { companyId: company.id, code: b.code, name: b.name, shortCode },
    });
    let mainWarehouseId: string | null = null;
    for (const [i, name] of b.warehouses.entries()) {
      const code = `${prefix(b.name)}-${String(i + 1).padStart(2, '0')}`;
      const warehouse = await prisma.warehouse.upsert({
        where: { companyId_code: { companyId: company.id, code } },
        update: { name },
        create: { companyId: company.id, branchId: branch.id, code, name, isMain: i === 0 },
      });
      if (i === 0) mainWarehouseId = warehouse.id;
    }
    const pointOfSale = await prisma.siatPointOfSale.upsert({
      where: { companyId_branchId_code: { companyId: company.id, branchId: branch.id, code: 0 } },
      update: {},
      create: { companyId: company.id, branchId: branch.id, code: 0, name: `Caja 1 · ${b.name}` },
    });
    // one cash register per SIAT point of sale (decision #3); its sales leave stock from the branch's main warehouse
    if (mainWarehouseId) {
      await prisma.cashRegister.upsert({
        where: { pointOfSaleId: pointOfSale.id },
        update: {},
        create: {
          companyId: company.id,
          branchId: branch.id,
          pointOfSaleId: pointOfSale.id,
          warehouseId: mainWarehouseId,
          name: pointOfSale.name,
        },
      });
    }
  }

  // Roles per company with their permissions
  for (const [key, def] of Object.entries(DEFAULT_ROLES)) {
    const role = await prisma.role.upsert({
      where: { companyId_key: { companyId: company.id, key } },
      update: { name: def.name },
      create: { companyId: company.id, key, name: def.name, isSystem: true },
    });
    await prisma.rolePermission.deleteMany({ where: { roleId: role.id } });
    await prisma.rolePermission.createMany({
      data: def.permissions.map((p: Permission) => ({ roleId: role.id, permissionKey: p })),
      skipDuplicates: true,
    });
  }

  // Company settings with their defaults (HU-INV-06). Thresholds without a value are not stored: the code reads the default.
  // The sales settings with a value are seeded too (HU-VEN-00); `sales.cancellationWindowDays` and
  // `sales.cashExpenseApprovalLimit` default to null (no limit), so they have no row either. The cash difference tolerance
  // (decision #17, HU-VEN-23) is "0.00": any difference goes to Accounting.
  for (const key of [
    'inventory.skuPrefix',
    'inventory.allowNegativeStock',
    'inventory.import.maxRows',
    'inventory.import.createMissingBrands',
    'sales.roundingMode',
    'sales.allowMixedPayment',
    'sales.quoteValidityDays',
    'sales.allowPartialDispatch',
    'sales.nitVerification',
    'sales.receiptFormat',
    'sales.qrConfirmTimeoutSeconds',
    'sales.cardPaymentEnabled',
    'sales.bulkPriceRequiresApproval',
    'sales.creditTermDays',
    'sales.cashDifferenceTolerance',
    'purchasing.usdExchangeRate',
    'sales.blockCreditWhenOverdue',
    'crm.visibility',
    'crm.opportunityStages',
    'crm.stageProbabilities',
    'crm.reminderChannels',
    'crm.opportunitySuggestThreshold',
    'accounting.fiscalYearEnd',
    'accounting.accountCodeMask',
    'accounting.posPostingMode',
    'accounting.closeRequiresVatPeriod',
    'accounting.inflationAdjustment',
  ] as const) {
    await prisma.companySetting.upsert({
      where: { companyId_key: { companyId: company.id, key } },
      update: {},
      create: { companyId: company.id, key, value: COMPANY_SETTING_DEFAULTS[key] },
    });
  }

  // the customer sectors every company starts with (decision #63)
  await seedCustomerSectors(prisma, company.id);

  // the chart of accounts, the current fiscal year, the cost centers and the default mappings (HU-CON-07, 09)
  await seedAccounting(prisma, company.id);

  return company;
}

/** Administrator membership with access to every branch of the company. */
export async function seedAdminMembership(prisma: PrismaClient, company: Company, admin: User): Promise<void> {
  const adminRole = await prisma.role.findUniqueOrThrow({
    where: { companyId_key: { companyId: company.id, key: 'admin' } },
  });
  await prisma.membership.upsert({
    where: { companyId_userId: { companyId: company.id, userId: admin.id } },
    update: { roleId: adminRole.id, allBranches: true, status: 'ACTIVE' },
    create: { companyId: company.id, userId: admin.id, roleId: adminRole.id, allBranches: true, status: 'ACTIVE' },
  });
}
