/**
 * Shared set-up of the integration tests of the automatic entries (HU-CON-02): a company with its chart of accounts, the account mappings, an open month, a
 * register and a shift, against the real Postgres. Every `seed` makes a new company, and `cleanup` removes all of them.
 */
import { PrismaClient } from '@prisma/client';
import { laPazToday } from '@rodasoft/domain';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../common/prisma.service';
import { AccountingPostingService } from './accounting-posting.service';

export const prisma = new PrismaClient();
export const service = new AccountingPostingService(prisma as unknown as PrismaService);
const run = randomUUID().slice(0, 8);
const companies: string[] = [];
const users: string[] = [];
let outbox = 0;
export const nextOutbox = () => `${Date.now()}${++outbox}`;
export const today = () => laPazToday(new Date());

type Role = [role: string, code: string, type: 'ASSET' | 'LIABILITY' | 'INCOME' | 'EXPENSE', nature: 'DEBIT' | 'CREDIT', requiresParty?: boolean];

const ROLES: Role[] = [
  ['cash.default', '1.1.1.01', 'ASSET', 'DEBIT'],
  ['sales.revenue', '4.1.1.01', 'INCOME', 'CREDIT'],
  ['vat.debit', '2.1.3.01', 'LIABILITY', 'CREDIT'],
  ['it.expense', '5.2.1.01', 'EXPENSE', 'DEBIT'],
  ['it.payable', '2.1.3.02', 'LIABILITY', 'CREDIT'],
  ['cogs', '5.1.1.01', 'EXPENSE', 'DEBIT'],
  ['inventory', '1.1.4.01', 'ASSET', 'DEBIT'],
  ['ar.customers', '1.1.2.01', 'ASSET', 'DEBIT'],
  ['sales.returns', '4.1.2.01', 'INCOME', 'DEBIT'],
  ['customer.store-credit', '2.1.4.01', 'LIABILITY', 'CREDIT'],
  ['sales.receipts.transfer', '1.1.1.05', 'ASSET', 'DEBIT'],
  ['sales.receipts.qr', '1.1.1.06', 'ASSET', 'DEBIT'],
  ['bank.charges', '5.4.1.01', 'EXPENSE', 'DEBIT'],
  ['itf.expense', '5.4.1.02', 'EXPENSE', 'DEBIT'],
  ['bank.interest', '4.3.2.01', 'INCOME', 'CREDIT'],
  ['cash.shortage', '5.2.3.01', 'EXPENSE', 'DEBIT'],
  ['cash.surplus', '4.2.1.01', 'INCOME', 'CREDIT'],
  ['cash.expense:FREIGHT', '5.2.4.01', 'EXPENSE', 'DEBIT'],
  ['expenses.default', '5.2.4.99', 'EXPENSE', 'DEBIT'],
  ['income.other', '4.2.1.99', 'INCOME', 'CREDIT'],
  ['grni', '2.1.1.02', 'LIABILITY', 'CREDIT'],
  ['imports.in-transit', '1.1.4.02', 'ASSET', 'DEBIT'],
  ['ap.suppliers', '2.1.1.01', 'LIABILITY', 'CREDIT', true],
  ['vat.credit', '1.1.3.01', 'ASSET', 'DEBIT'],
  ['bank.bob', '1.1.1.02', 'ASSET', 'DEBIT'],
  ['bank.usd', '1.1.1.03', 'ASSET', 'DEBIT'],
  ['fx.gain', '4.2.2.01', 'INCOME', 'CREDIT'],
  ['fx.loss', '5.2.5.01', 'EXPENSE', 'DEBIT'],
];

export async function seed(label: string, startDate: string | null = '2020-01-01') {
  const company = await prisma.company.create({ data: { slug: `acc-${label}-${run}`, legalName: `Acc ${label} ${run} S.R.L.`, tradeName: `Acc ${label} ${run}`, nit: `${run}${label}` } });
  companies.push(company.id);
  const user = await prisma.user.create({ data: { email: `acc-${label}-${run}@test.local`, name: `Cajero ${label}`, passwordHash: 'x' } });
  users.push(user.id);
  const branch = await prisma.branch.create({ data: { companyId: company.id, code: 1, name: 'Central' } });
  const warehouse = await prisma.warehouse.create({ data: { companyId: company.id, branchId: branch.id, code: 'A1', name: 'Almacén' } });
  const day = today();
  const year = Number(day.slice(0, 4));
  const fiscalYear = await prisma.fiscalYear.create({ data: { companyId: company.id, year, startDate: new Date(`${year}-01-01`), endDate: new Date(`${year}-12-31`) } });
  const period = await prisma.accountingPeriod.create({
    data: { companyId: company.id, fiscalYearId: fiscalYear.id, period: day.slice(0, 7), startDate: new Date(`${day.slice(0, 7)}-01`), endDate: new Date(`${day.slice(0, 7)}-28`) },
  });
  const accounts = new Map<string, string>();
  for (const [role, code, type, nature, requiresParty] of ROLES) {
    const account = await prisma.account.create({ data: { companyId: company.id, code, name: role, level: 4, type, nature, requiresParty: requiresParty ?? false } });
    accounts.set(role, account.id);
    await prisma.accountMapping.create({ data: { companyId: company.id, role, accountId: account.id } });
  }
  const pos = await prisma.siatPointOfSale.create({ data: { companyId: company.id, branchId: branch.id, code: 1, name: 'POS 1' } });
  const register = await prisma.cashRegister.create({ data: { companyId: company.id, branchId: branch.id, pointOfSaleId: pos.id, warehouseId: warehouse.id, name: 'Caja 1' } });
  const shift = await prisma.cashShift.create({ data: { number: `T-${run}-${label}`, companyId: company.id, registerId: register.id, openingFloat: '100.00', openedById: user.id } });
  if (startDate) await prisma.companySetting.create({ data: { companyId: company.id, key: 'accounting.startDate', value: startDate } });
  return { company, user, branch, warehouse, period, accounts, shift, register };
}

export type Seed = Awaited<ReturnType<typeof seed>>;

export async function newSale(s: Seed, number: string, total = '113.00') {
  const checkout = await prisma.posCheckout.create({ data: { companyId: s.company.id, cashierId: s.user.id, shiftId: s.shift.id, status: 'COMPLETED' } });
  return prisma.sale.create({
    data: {
      companyId: s.company.id,
      number,
      checkoutId: checkout.id,
      shiftId: s.shift.id,
      branchId: s.branch.id,
      warehouseId: s.warehouse.id,
      subtotal: total,
      total,
      createdById: s.user.id,
      payments: { create: [{ companyId: s.company.id, method: 'CASH', amount: total }] },
    },
  });
}

export const entriesOf = (s: Seed) => prisma.journalEntry.findMany({ where: { companyId: s.company.id }, include: { lines: { orderBy: { lineNo: 'asc' } } }, orderBy: { number: 'asc' } });

/** The amounts of an entry by account role: `{ 'cash.default': { debit: '113.00', credit: '0.00' }, ... }`. */
export function linesByRole(s: Seed, entry: Awaited<ReturnType<typeof entriesOf>>[number] | undefined) {
  const roleOf = new Map([...s.accounts.entries()].map(([role, id]) => [id, role]));
  const out: Record<string, { debit: string; credit: string }> = {};
  for (const line of entry?.lines ?? []) {
    const role = roleOf.get(line.accountId) ?? line.accountId;
    out[role] = { debit: line.debit.toFixed(2), credit: line.credit.toFixed(2) };
  }
  return out;
}

/** An entry with a debit total equal to its credit total. */
export function isBalancedEntry(entry: Awaited<ReturnType<typeof entriesOf>>[number] | undefined): boolean {
  if (!entry || entry.lines.length < 2) return false;
  const sum = (side: 'debit' | 'credit') => entry.lines.reduce((acc, line) => acc + Math.round(Number(line[side]) * 100), 0);
  return sum('debit') === sum('credit') && sum('debit') > 0;
}

export async function cleanup(): Promise<void> {
  const where = { companyId: { in: companies } };
  await prisma.pendingPosting.deleteMany({ where });
  await prisma.depreciationRunLine.deleteMany({ where });
  await prisma.depreciationRun.deleteMany({ where });
  await prisma.fixedAsset.deleteMany({ where });
  await prisma.assetCategory.deleteMany({ where });
  await prisma.bankMatch.deleteMany({ where });
  await prisma.bankReconciliation.deleteMany({ where });
  await prisma.bankMovement.updateMany({ where, data: { statementLineId: null, parentMovementId: null } });
  await prisma.bankStatementLine.deleteMany({ where });
  await prisma.bankStatement.deleteMany({ where });
  await prisma.bankMovement.deleteMany({ where });
  await prisma.journalLine.deleteMany({ where });
  await prisma.journalEntry.updateMany({ where, data: { reversalOfId: null } });
  await prisma.journalEntry.deleteMany({ where });
  await prisma.journalSequence.deleteMany({ where });
  await prisma.collectionAllocation.deleteMany({ where });
  await prisma.collectionTender.deleteMany({ where });
  await prisma.collection.deleteMany({ where });
  await prisma.storeCreditRefund.deleteMany({ where });
  await prisma.withholding.deleteMany({ where });
  await prisma.taxReminder.deleteMany({ where });
  await prisma.taxReturn.deleteMany({ where });
  await prisma.supplierPaymentAllocation.deleteMany({ where });
  await prisma.supplierPayment.deleteMany({ where });
  await prisma.paymentAccount.deleteMany({ where });
  await prisma.purchaseInvoice.deleteMany({ where });
  await prisma.goodsReceipt.deleteMany({ where });
  await prisma.importFile.deleteMany({ where });
  await prisma.purchaseOrder.deleteMany({ where });
  await prisma.supplier.deleteMany({ where });
  // stock movements are immutable: the tests that wrote some purge them with the triggers off
  await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SET LOCAL session_replication_role = replica`;
    await tx.stockMovement.deleteMany({ where });
  });
  await prisma.product.deleteMany({ where });
  await prisma.category.deleteMany({ where });
  await prisma.brand.deleteMany({ where });
  await prisma.saleReturn.deleteMany({ where });
  await prisma.cashMovement.deleteMany({ where });
  await prisma.salePayment.deleteMany({ where });
  await prisma.sale.deleteMany({ where });
  await prisma.posCheckout.deleteMany({ where });
  await prisma.customer.deleteMany({ where });
  await prisma.documentSequence.deleteMany({ where });
  await prisma.cashShift.deleteMany({ where });
  await prisma.cashRegister.deleteMany({ where });
  await prisma.siatPointOfSale.deleteMany({ where });
  await prisma.accountMapping.deleteMany({ where });
  await prisma.account.deleteMany({ where });
  await prisma.accountingPeriod.deleteMany({ where });
  await prisma.fiscalYear.deleteMany({ where });
  await prisma.companySetting.deleteMany({ where });
  await prisma.warehouse.deleteMany({ where });
  await prisma.costCenter.deleteMany({ where });
  await prisma.branch.deleteMany({ where });
  await prisma.user.deleteMany({ where: { id: { in: users } } });
  await prisma.company.deleteMany({ where: { id: { in: companies } } });
  await prisma.$disconnect();
}
