import { PrismaClient } from '@prisma/client';
import type { Page } from '@playwright/test';
import ExcelJS from 'exceljs';

/** The company the demo administrator works in, to clean up what a CRM test creates. */
export async function demoCompanyId(prisma: PrismaClient): Promise<string> {
  const branch = await prisma.branch.findFirstOrThrow({ where: { name: 'Huayna Kapac' }, select: { companyId: true } });
  return branch.companyId;
}

/** Removes the customers a run created (and what hangs from them) by the prefix of their name. */
export async function cleanCrm(prisma: PrismaClient, prefix: string): Promise<void> {
  const customers = await prisma.customer.findMany({ where: { name: { startsWith: prefix } }, select: { id: true } });
  const ids = customers.map((customer) => customer.id);
  if (ids.length > 0) {
    await prisma.crmActivity.deleteMany({ where: { customerId: { in: ids } } });
    await prisma.opportunity.deleteMany({ where: { customerId: { in: ids } } });
    await prisma.customerContact.deleteMany({ where: { customerId: { in: ids } } });
    await prisma.customer.deleteMany({ where: { id: { in: ids }, sales: { none: {} }, quotes: { none: {} } } });
  }
  await prisma.customerSegment.deleteMany({ where: { name: { startsWith: prefix } } });
}

/** An .xlsx with the template headers and the given rows, written to a buffer the browser can upload. */
export async function customersSheet(rows: string[][]): Promise<{ name: string; mimeType: string; buffer: Buffer }> {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('Clientes');
  sheet.addRow(['Razón social', 'NIT', 'Sector', 'Vendedor (correo)', 'Ciudad', 'Dirección', 'Correo', 'Teléfono']);
  for (const row of rows) sheet.addRow(row);
  return {
    name: 'clientes-e2e.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from(await workbook.xlsx.writeBuffer()),
  };
}

/** Clicks the chip with this label (the chip host does not react, its button does). */
export async function chip(page: Page, label: string, scope = 'main') {
  await page.locator(`${scope} rs-filter-chip`).filter({ hasText: label }).getByRole('button').first().click();
}
