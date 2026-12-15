import { PrismaClient } from '@prisma/client';
import { expect, test } from '@playwright/test';
import { login } from './support/auth';
import { cleanCrm, demoCompanyId } from './support/crm';
import { resetAdminShifts, sellableCode, sellOne } from './support/invoicing';

/**
 * HU-CRM-08 · the 360° view of a customer with a purchase: the four tabs (Resumen, Compras y documentos, Saldo y crédito, Contactos)
 * show the KPIs of the year, the sale among the documents, the credit term and the primary contact, and "Nueva cotización" opens the
 * quote editor for that customer. The sale is made at the real POS and then given to the customer in the database (the POS sells to
 * the final consumer by default). Needs the demo data from `pnpm db:seed`. The customer stays because a sale points to it; its
 * contacts and activities are removed, and the administrator's shifts are closed before and after.
 */

const run = Date.now().toString().slice(-8);
const PREFIX = `E2E 360 ${run}`;
const CUSTOMER = `${PREFIX} Agroindustrial`;
const CONTACT = 'Lucía Fernández';

const prisma = new PrismaClient();
let customerId = '';

test.beforeAll(async () => {
  await resetAdminShifts(prisma);
  await cleanCrm(prisma, 'E2E 360');
  const companyId = await demoCompanyId(prisma);
  const customer = await prisma.customer.create({
    data: {
      companyId,
      name: CUSTOMER,
      documentType: 5,
      documentNumber: `66${run}`,
      city: 'Santa Cruz',
      email: `compras-${run}@agro.test`,
      creditEnabled: true,
      creditTermDays: 30,
      discountType: 'PERCENT',
      discountValue: 5,
    },
  });
  customerId = customer.id;
  await prisma.customerContact.create({
    data: {
      companyId,
      customerId,
      name: CONTACT,
      role: 'Jefa de compras',
      phone: '71234567',
      isPrimary: true,
    },
  });
});

test.afterAll(async () => {
  await resetAdminShifts(prisma);
  await cleanCrm(prisma, 'E2E 360');
  await prisma.$disconnect();
});

test(
  'the four tabs of a customer show its purchase, credit and contact, and a quote starts from the record',
  { tag: ['@HU-CRM-08'] },
  async ({ page }) => {
    await login(page);
    const sale = await sellOne(page, await sellableCode(prisma));
    await prisma.sale.updateMany({ where: { number: sale }, data: { customerId } });

    await page.goto(`/crm/customers/${customerId}`);
    await expect(page.getByRole('heading', { name: CUSTOMER, level: 1 })).toBeVisible();
    const tabs = page.getByRole('tablist', { name: 'Secciones del cliente' });
    const kpis = page.locator('rs-kpi-card');

    // Resumen: purchases of the year, balance and last purchase
    const year = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/La_Paz', year: 'numeric' }).format(
      new Date(),
    );
    await expect(kpis.filter({ hasText: `Compras de ${year}` })).not.toContainText('Bs 0,00');
    await expect(kpis.filter({ hasText: 'Saldo por cobrar' })).toBeVisible();
    await expect(kpis.filter({ hasText: 'Última compra' })).not.toContainText('—');
    await expect(page.locator('main')).toContainText('Datos fiscales');
    await expect(page.locator('main')).toContainText(`66${run}`);

    // Compras y documentos: the sale is there
    await tabs.getByRole('tab', { name: 'Compras y documentos' }).click();
    await expect(page.locator('rs-doc-table tbody tr').filter({ hasText: sale })).toBeVisible();

    // Saldo y crédito: the term and the discount of the record
    await tabs.getByRole('tab', { name: 'Saldo y crédito' }).click();
    await expect(kpis.filter({ hasText: 'Plazo de crédito' })).toContainText('30');
    await expect(kpis.filter({ hasText: 'Descuento' })).toContainText('5');

    // Contactos: the primary contact
    await tabs.getByRole('tab', { name: 'Contactos' }).click();
    const contact = page.getByTestId('contact-row').filter({ hasText: CONTACT });
    await expect(contact).toContainText('Principal');
    await expect(contact).toContainText('Jefa de compras');

    // "Nueva cotización" opens the editor with the customer already chosen
    await page.getByTestId('customer-new-quote').click();
    await expect(page).toHaveURL(new RegExp(`/sales/quotes/new\\?customerId=${customerId}`));
    await expect(page.locator('main')).toContainText(CUSTOMER);
  },
);
