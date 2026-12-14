import { PrismaClient } from '@prisma/client';
import { expect, Page, test } from '@playwright/test';
import ExcelJS from 'exceljs';
import { readFile } from 'node:fs/promises';
import { login } from './support/auth';
import { cleanCrm, demoCompanyId } from './support/crm';

/**
 * HU-CRM-11 · a segment of one sector is saved and exported: the Excel and the CSV carry the columns of the story (customer, primary
 * contact, phone, WhatsApp, e-mail, term and discount) and only the active customers of the segment. The test creates its own sector
 * with two active customers and one inactive, so the segment holds exactly what it expects. Needs the demo data from `pnpm db:seed`.
 * Customers, segment and sector carry a prefix and are removed before and after.
 */

const run = Date.now().toString().slice(-8);
const PREFIX = `E2E Segmento ${run}`;
const SECTOR = `${PREFIX} Pesca`;
const ACTIVE = [`${PREFIX} Pesquera Norte`, `${PREFIX} Pesquera Sur`];
const INACTIVE = `${PREFIX} Pesquera Cerrada`;
const HEADER = [
  'Cliente',
  'Contacto principal',
  'Teléfono',
  'WhatsApp',
  'Correo',
  'Plazo de crédito',
  'Descuento',
];

const prisma = new PrismaClient();
let companyId = '';

async function cleanup() {
  await cleanCrm(prisma, 'E2E Segmento');
  await prisma.customerSector.deleteMany({ where: { name: { startsWith: 'E2E Segmento' } } });
}

test.beforeAll(async () => {
  await cleanup();
  companyId = await demoCompanyId(prisma);
  const sector = await prisma.customerSector.create({ data: { companyId, name: SECTOR, position: 999 } });
  for (const [index, name] of [...ACTIVE, INACTIVE].entries()) {
    const customer = await prisma.customer.create({
      data: {
        companyId,
        name,
        documentType: 5,
        documentNumber: `44${run}${index}`,
        sectorId: sector.id,
        email: `cliente${index}-${run}@pesca.test`,
        status: name === INACTIVE ? 'INACTIVE' : 'ACTIVE',
      },
    });
    await prisma.customerContact.create({
      data: {
        companyId,
        customerId: customer.id,
        name: `Contacto ${index}`,
        phone: `7000000${index}`,
        whatsapp: `7000000${index}`,
        isPrimary: true,
      },
    });
  }
});

test.afterAll(async () => {
  await cleanup();
  await prisma.$disconnect();
});

/** Opens the export dialog of the segment from its row menu, picks the format and downloads the file. */
async function exportAs(page: Page, code: string, format: 'Excel (.xlsx)' | 'CSV') {
  await page.getByRole('button', { name: `Acciones del segmento ${code}` }).click();
  await page.getByRole('menuitem', { name: 'Exportar' }).click();
  const dialog = page.getByRole('dialog', { name: 'Exportar segmento' });
  await expect(dialog.getByTestId('export-summary')).toContainText(code);
  await dialog.getByText(format, { exact: true }).click();
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    dialog.getByTestId('export-confirm').click(),
  ]);
  return download;
}

test(
  'a segment is exported to Excel and CSV with the story columns and only its active customers',
  { tag: ['@HU-CRM-11'] },
  async ({ page }) => {
    await login(page);
    await page.goto('/crm/segments/new');
    await page.getByTestId('segment-name').fill(`${PREFIX} Pesca activa`);
    await page.locator('#segment-sector').click();
    await page.getByRole('option', { name: SECTOR }).click();
    await expect(page.getByTestId('segment-count')).toContainText(/Clientes 2 de \d+/);
    await page.getByTestId('segment-save').click();
    await expect(page).toHaveURL(/\/crm\/segments$/);
    const segment = await prisma.customerSegment.findFirstOrThrow({
      where: { companyId, name: `${PREFIX} Pesca activa` },
      select: { code: true },
    });

    // Excel: one sheet, the header of the story and the two active customers
    const xlsx = await exportAs(page, segment.code, 'Excel (.xlsx)');
    expect(xlsx.suggestedFilename()).toBe(`segmento-${segment.code.toLowerCase()}.xlsx`);
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load((await readFile(await xlsx.path())).buffer as ArrayBuffer);
    const sheet = workbook.worksheets[0];
    const rows = sheet.getSheetValues().filter(Boolean) as unknown[][];
    const cells = rows.map((row) => row.slice(1).map((cell) => String(cell ?? '')));
    const header = cells.findIndex((row) => row[0] === 'Cliente');
    expect(cells[header]).toEqual(HEADER);
    const names = cells.slice(header + 1).map((row) => row[0]);
    expect(names.sort()).toEqual([...ACTIVE].sort());
    expect(
      cells
        .slice(header + 1)
        .map((row) => row[1])
        .sort(),
    ).toEqual(['Contacto 0', 'Contacto 1']);

    // CSV: the same columns and customers
    const csv = await exportAs(page, segment.code, 'CSV');
    expect(csv.suggestedFilename()).toBe(`segmento-${segment.code.toLowerCase()}.csv`);
    const text = (await readFile(await csv.path(), 'utf8')).replace(/^﻿/, '');
    const lines = text.trim().split(/\r?\n/);
    expect(lines[0]).toContain(HEADER.join(lines[0].includes(';') ? ';' : ','));
    expect(lines).toHaveLength(3);
    for (const name of ACTIVE) expect(text).toContain(name);
    expect(text).not.toContain(INACTIVE);
  },
);
