import { PrismaClient } from '@prisma/client';
import { expect, test } from '@playwright/test';
import { login } from './support/auth';

/**
 * HU-CFG-04 · Configuración › Numeración with the demo administrator: the series of the CRM segments (one series for the whole
 * company) gets a new prefix and four digits; the preview shows the next number as it will be printed, a next number that is not
 * above the last one issued is refused, and the list shows the new example. SIAT invoices are listed read-only. Needs the demo data
 * from `pnpm db:seed`. The series is put back as it was at the end (prefix, digits and counter).
 */

const prisma = new PrismaClient();
let companyId = '';
let original: { prefix: string | null; padding: number | null; last: bigint } | null = null;

test.beforeAll(async () => {
  companyId = (await prisma.company.findFirstOrThrow({ where: { slug: 'rodalaser' }, select: { id: true } }))
    .id;
  const row = await prisma.documentSequence.findFirst({
    where: { companyId, key: 'SEGMENT', branchId: null },
    select: { prefix: true, padding: true, last: true },
  });
  original = row ? { prefix: row.prefix, padding: row.padding, last: BigInt(row.last) } : null;
});

test.afterAll(async () => {
  if (original) {
    await prisma.documentSequence.updateMany({
      where: { companyId, key: 'SEGMENT', branchId: null },
      data: { prefix: original.prefix, padding: original.padding, last: original.last },
    });
  } else {
    await prisma.documentSequence.deleteMany({ where: { companyId, key: 'SEGMENT', branchId: null } });
  }
  await prisma.$disconnect();
});

test(
  'Management changes the prefix and digits of a series; the number never goes back',
  { tag: ['@HU-CFG-04'] },
  async ({ page }) => {
    await login(page);
    await page.goto('/settings/numbering');
    await expect(page.getByRole('heading', { name: 'Numeración de documentos', level: 1 })).toBeVisible();

    // SIAT invoices are numbered by the SIAT: listed, not editable here
    const invoices = page
      .locator('rs-doc-table tbody tr')
      .filter({ hasText: 'Se numera en su módulo' })
      .first();
    await expect(invoices).toBeVisible();

    const last = Number(original?.last ?? 0n);
    await page.getByTestId('numbering-edit-SEGMENT').click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByTestId('numbering-next')).toBeVisible();

    // going back (or staying) on the counter is refused
    await dialog.getByTestId('numbering-next').fill(String(last));
    await dialog.getByTestId('numbering-save').click();
    await expect(dialog).toContainText(`Debe ser mayor al último emitido (${last}).`);

    await dialog.getByTestId('numbering-prefix').fill('SEG-');
    await dialog.getByTestId('numbering-padding').fill('4');
    await dialog.getByTestId('numbering-next').fill(String(last + 1));
    const expected = `SEG-${String(last + 1).padStart(4, '0')}`;
    await expect(dialog.getByTestId('numbering-preview')).toContainText(expected);
    await dialog.getByTestId('numbering-save').click();
    await expect(page.getByText('Numeración guardada.')).toBeVisible();

    await expect(page.locator('rs-doc-table tbody tr').filter({ hasText: expected })).toHaveCount(1);
  },
);
