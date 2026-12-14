import { PrismaClient } from '@prisma/client';
import { expect, test } from '@playwright/test';
import { login } from './support/auth';

/**
 * HU-CON-03, 14, 15 · receivables: a credit sale at the POS, a partial cash collection in Cobranzas, the printed receipt, the aging, the statement and its
 * e-mail (read back from Mailpit). Needs the demo data from `pnpm db:seed` (registers, the 6205 bearings with stock and the administrator), the API, and the
 * worker for the e-mail; Mailpit answers on :8025 (`pnpm dev:infra`). The customer is created straight in the database (the credit flag is Management's);
 * the test closes the administrator's open shifts before and after the run, and removes the customer if it has no sale left.
 */

const EMAIL = process.env['SEED_ADMIN_EMAIL'] ?? 'admin@rodalaser.local';
const BRANCH = 'Huayna Kapac';
const run = Date.now().toString().slice(-8);
const CREDIT_NIT = `67${run}`;
const CUSTOMER_NAME = `Cobranza E2E ${run}`;
const CUSTOMER_EMAIL = `cobranza-${run}@example.test`;
const MAILPIT = process.env['MAILPIT_URL'] ?? 'http://localhost:8025';
/** SIN catalog: 5 is the NIT. */
const NIT = 5;

const prisma = new PrismaClient();
let code = '';

async function reset() {
  const user = await prisma.user.findUnique({ where: { email: EMAIL }, select: { id: true } });
  if (user) {
    await prisma.posCheckout.deleteMany({
      where: { cashierId: user.id, status: { in: ['OPEN', 'PAYING'] } },
    });
    await prisma.cashShift.updateMany({
      where: { openedById: user.id, status: 'OPEN' },
      data: { status: 'CLOSED', closedAt: new Date() },
    });
  }
  // a customer with sales stays (the sale keeps its row): only an unused one can go
  await prisma.customer.deleteMany({ where: { documentNumber: CREDIT_NIT, sales: { none: {} } } });
}

test.beforeAll(async () => {
  await reset();
  const branch = await prisma.branch.findFirstOrThrow({
    where: { name: BRANCH },
    select: { companyId: true },
  });
  await prisma.customer.create({
    data: {
      companyId: branch.companyId,
      name: CUSTOMER_NAME,
      documentType: NIT,
      documentNumber: CREDIT_NIT,
      creditEnabled: true,
      creditTermDays: 30,
      email: CUSTOMER_EMAIL,
    },
  });
  const register = await prisma.cashRegister.findFirstOrThrow({
    where: { status: 'ACTIVE', branch: { name: BRANCH } },
    orderBy: { name: 'asc' },
    select: { warehouseId: true },
  });
  const levels = await prisma.stockLevel.findMany({
    where: {
      warehouseId: register.warehouseId,
      product: { status: 'ACTIVE', manufacturerCode: { startsWith: '6205' } },
    },
    select: { quantity: true, reserved: true, product: { select: { manufacturerCode: true } } },
    orderBy: { product: { manufacturerCode: 'asc' } },
  });
  const level = levels.find((l) => l.quantity - l.reserved >= 2);
  if (!level) throw new Error('The seed has no 6205 bearing with stock in the register warehouse');
  code = level.product.manufacturerCode;
});

test.afterAll(async () => {
  await reset();
  await prisma.$disconnect();
});

test(
  'a credit sale is collected in part in Cobranzas, the receipt prints, the aging and the statement show it, and the statement is e-mailed',
  { tag: ['@HU-CON-03', '@HU-CON-14', '@HU-CON-15'] },
  async ({ page, context }) => {
    await login(page);

    // open the register and sell on credit to the customer (HU-VEN-01, HU-VEN-34)
    await page.goto('/sales/cash-register/open');
    await page.locator('#cash-register').click();
    await page.locator('li[role="option"]').filter({ hasText: BRANCH }).first().click();
    await page.locator('#cash-float').fill('500,00');
    await page.getByRole('button', { name: 'Abrir caja' }).click();
    await expect(page).toHaveURL(/\/sales\/pos$/);

    const sale = page.getByRole('complementary', { name: 'Venta actual' });
    await page.keyboard.press('F2');
    const search = page.getByRole('searchbox', { name: 'Buscar producto' });
    await search.fill(code);
    await expect(page.locator('rs-pos-result-row').first()).toContainText(code);
    await Promise.all([
      page.waitForResponse((r) => r.url().includes('/checkout/items') && r.request().method() === 'POST'),
      search.press('Enter'),
    ]);
    await expect(sale.locator('rs-pos-cart-line')).toHaveCount(1);

    await page.keyboard.press('F4');
    const customers = page.getByRole('dialog', { name: 'Cliente y datos de factura' });
    await customers.getByRole('searchbox').fill(CREDIT_NIT);
    await customers.getByRole('button', { pressed: false }).filter({ hasText: CUSTOMER_NAME }).click();
    await customers.getByRole('button', { name: `Usar ${CUSTOMER_NAME}` }).click();
    await expect(customers).toHaveCount(0);

    await page.keyboard.press('F9');
    const payment = page.getByRole('dialog', { name: 'Cobrar venta' });
    await payment.locator('rs-filter-chip[label="Crédito"]').getByRole('button').click();
    await payment.getByRole('button', { name: '30 días' }).click();
    await payment.getByTestId('credit-confirm').click();
    await expect(page.getByRole('dialog', { name: 'Venta completada' })).toBeVisible();

    // Cobranzas lists the customer with the debt; collect 10,00 in cash
    await page.goto('/accounting/receivables');
    await page.getByTestId('receivables-search').fill(CREDIT_NIT);
    await page.getByTestId('receivables-search').press('Enter');
    const collect = page.locator('[data-testid^="receivable-collect-"]').first();
    await expect(collect).toBeVisible();
    await collect.click();

    await expect(page.getByTestId('collection-cash-note')).toContainText('turno abierto');
    await page.getByTestId('collection-tender-0').getByRole('textbox').fill('10,00');
    await page.getByTestId('collection-apply-oldest').click();
    await expect(page.getByTestId('collection-difference')).toHaveText('0,00');
    await page.getByTestId('collection-save').click();

    // the collection: partial, so the document still owes the rest; its receipt opens in its own tab and prints
    await expect(page).toHaveURL(/\/accounting\/collections\/[0-9a-f-]+$/);
    await expect(page.getByTestId('collection-status')).toHaveText('Registrado');
    await expect(page.getByTestId('collection-total')).toHaveText('10,00');
    const [receipt] = await Promise.all([
      context.waitForEvent('page'),
      page.getByTestId('collection-print').click(),
    ]);
    await receipt.waitForLoadState();
    await expect(receipt.locator('rs-receipt')).toContainText('Recibo de cobro');
    await expect(receipt.locator('rs-receipt')).toContainText(CUSTOMER_NAME);
    await receipt.close();

    // the aging shows the customer with what is left
    await page.goto('/accounting/aging');
    await expect(page.locator('main')).toContainText(CUSTOMER_NAME);
    await expect(page.getByTestId('aging-total')).not.toHaveText('0,00');

    // the statement lists the sale and the collection, and the PDF downloads
    await page.goto('/accounting/receivables');
    await page.getByTestId('receivables-search').fill(CREDIT_NIT);
    await page.getByTestId('receivables-search').press('Enter');
    await page.locator('[data-testid^="receivable-link-"]').first().click();
    await expect(page).toHaveURL(/\/accounting\/customers\/[0-9a-f-]+\/statement$/);
    await expect(page.locator('main')).toContainText('Venta a crédito');
    await expect(page.locator('main')).toContainText('Cobro CB-');
    const download = page.waitForEvent('download');
    await page.getByTestId('statement-pdf').click();
    expect((await download).suggestedFilename()).toMatch(/\.pdf$/);

    // the e-mail goes through the worker and arrives in Mailpit
    await page.getByTestId('statement-email').click();
    await page.getByTestId('statement-email-confirm').click();
    await expect(page.getByText('El estado de cuenta se enviará')).toBeVisible();
    await expect
      .poll(
        async () => {
          const response = await page.request.get(`${MAILPIT}/api/v1/search`, {
            params: { query: `to:${CUSTOMER_EMAIL}` },
          });
          return ((await response.json()) as { messages_count?: number }).messages_count ?? 0;
        },
        { timeout: 30_000 },
      )
      .toBeGreaterThan(0);
  },
);
