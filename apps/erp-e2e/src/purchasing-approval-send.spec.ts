import { PrismaClient } from '@prisma/client';
import { expect, test } from '@playwright/test';
import { login } from './support/auth';
import { cleanPurchasing, createOrder, createSupplier, scope, type Scope } from './support/purchasing';

/**
 * HU-COM-11, 12 · An order is sent to approval, Management queries it (the comment is required), it goes back to the draft, is sent
 * again, approved from the approvals inbox, and sent to the supplier by e-mail and then printed. Needs the demo data from
 * `pnpm db:seed`. It creates its own supplier and order and removes them afterwards. The e-mail goes to the outbox only.
 */

const EMAIL = process.env['SEED_ADMIN_EMAIL'] ?? 'admin@rodalaser.local';
const prisma = new PrismaClient();
let s: Scope;

test.beforeAll(async () => {
  s = await scope(prisma, EMAIL);
  await cleanPurchasing(prisma, s.companyId);
  // every order needs a decision: no threshold
  await prisma.companySetting.deleteMany({
    where: { companyId: s.companyId, key: 'purchasing.approvalThreshold' },
  });
});

test.afterAll(async () => {
  await cleanPurchasing(prisma, s.companyId);
  await prisma.$disconnect();
});

test(
  'an order is queried, sent again, approved from the inbox and sent to the supplier',
  { tag: ['@HU-COM-11', '@HU-COM-12'] },
  async ({ page }) => {
    const supplier = await createSupplier(prisma, s, 'Aprobación', { email: 'ventas@e2e-compras.test' });
    const order = await createOrder(prisma, s, supplier, {
      status: 'DRAFT',
      quantity: 10,
      unitCost: '25.0000',
      number: `E2E-${String(Date.now()).slice(-6)}`,
    });
    await page.context().addInitScript(() => {
      (window as unknown as { __opened: string[] }).__opened = [];
      window.open = (url?: string | URL) => {
        (window as unknown as { __opened: string[] }).__opened.push(String(url));
        return null;
      };
    });
    await login(page);

    // ── submit, then Management queries it ──
    await page.goto(`/purchasing/orders/${order.id}`);
    await page.getByTestId('order-send-approval').click();
    await expect(page.getByTestId('order-status')).toContainText('Por aprobar');
    await page.getByTestId('order-decide').click();
    await page.locator('rs-radio-card', { hasText: 'Observar' }).click();
    await page.getByTestId('decision-confirm').click();
    // the comment is required to query
    await expect(page.getByText('Escribe el motivo')).toBeVisible();
    await page.getByTestId('decision-comment').fill('Falta el costo del flete');
    await page.getByTestId('decision-confirm').click();
    await expect(page.getByTestId('order-status')).toContainText('Borrador');
    await expect(page.getByTestId('order-queried')).toContainText('Falta el costo del flete');

    // ── submitted again: it waits in the approvals inbox, and is approved there ──
    await page.getByTestId('order-send-approval').click();
    await expect(page.getByTestId('order-status')).toContainText('Por aprobar');
    await page.goto('/sales/approvals');
    await expect(page.getByText('Órdenes de compra').first()).toBeVisible();
    await expect(page.getByText(order.number).first()).toBeVisible();
    // "Ver detalle" of the card opens the order, where Management decides
    await page.goto(`/purchasing/orders/${order.id}`);
    await page.getByTestId('order-decide').click();
    await page.getByTestId('decision-confirm').click();
    await expect(page.getByTestId('order-status')).toContainText('Aprobada');

    // ── sent by e-mail (prefilled from the supplier file) ──
    await page.getByTestId('order-send').click();
    await expect(page.getByTestId('send-email')).toHaveValue('ventas@e2e-compras.test');
    await page.getByTestId('send-confirm').click();
    await expect(page.getByTestId('order-status')).toContainText('Enviada al proveedor');
    await expect(page.getByTestId('order-sent-note')).toContainText('ventas@e2e-compras.test');
    const mail = await prisma.outboxEvent.findFirst({
      where: { companyId: s.companyId, type: 'purchase-order.email' },
    });
    expect(mail).not.toBeNull();

    // ── the printed copy opens in its own tab ──
    await page.getByTestId('order-print').click();
    expect(await page.evaluate(() => (window as unknown as { __opened: string[] }).__opened)).toEqual([
      expect.stringContaining(`/purchasing/orders/${order.id}/print`),
    ]);
  },
);
