import { PrismaClient } from '@prisma/client';
import { expect, test } from '@playwright/test';
import { login } from './support/auth';
import { cleanPurchasing, createOrder, createSupplier, scope, type Scope } from './support/purchasing';

/**
 * HU-COM-12, 15, 16, 04, 17 · An order to a foreign supplier is sent, which opens the import file; the file is shipped and marked in
 * customs, the goods are received, the costs are registered, the expenses are apportioned and the file is confirmed with "Mantener
 * costo actual". Needs the demo data from `pnpm db:seed`. The stock movements of the receipt cannot be deleted (the kardex is
 * immutable): the flow adds 4 pieces to the first product of the demo. The cost of the product is left as it is.
 */

const EMAIL = process.env['SEED_ADMIN_EMAIL'] ?? 'admin@rodalaser.local';
const prisma = new PrismaClient();
let s: Scope;

test.beforeAll(async () => {
  s = await scope(prisma, EMAIL);
  await cleanPurchasing(prisma, s.companyId);
});

test.afterAll(async () => {
  await cleanPurchasing(prisma, s.companyId);
  await prisma.$disconnect();
});

test(
  'a foreign order opens a file that is shipped, received, costed, apportioned and confirmed',
  { tag: ['@HU-COM-12', '@HU-COM-15', '@HU-COM-16', '@HU-COM-04', '@HU-COM-17'] },
  async ({ page }) => {
    const supplier = await createSupplier(prisma, s, 'Exterior', {
      foreign: true,
      email: 'export@e2e-compras.test',
    });
    // an approved order: only the sending is left
    const order = await createOrder(prisma, s, supplier, {
      status: 'SENT',
      quantity: 4,
      unitCost: '100.0000',
      number: `E2E-${String(Date.now()).slice(-6)}`,
    });
    await prisma.purchaseOrder.update({
      where: { id: order.id },
      data: { status: 'APPROVED', sentAt: null },
    });
    const costBefore =
      (await prisma.product.findUniqueOrThrow({ where: { id: s.productId } })).cost?.toFixed(4) ?? null;
    await login(page);

    // ── CO-08 · sending the order opens the import file ──
    await page.goto(`/purchasing/orders/${order.id}`);
    await page.getByTestId('order-send').click();
    await page.getByTestId('send-confirm').click();
    await expect(page.getByTestId('order-status')).toContainText('En importación');
    const file = await prisma.importFile.findFirstOrThrow({ where: { purchaseOrderId: order.id } });
    expect(file.status).toBe('ORDERED');

    // ── CO-13/14 · the list and the file: shipped, then in customs ──
    await page.goto('/purchasing/imports');
    await expect(page.getByText(file.number).first()).toBeVisible();
    await page.goto(`/purchasing/imports/${file.id}`);
    await expect(page.getByTestId('import-status')).toContainText('Orden enviada');
    await page.getByTestId('import-ship').click();
    await expect(page.getByTestId('import-status')).toContainText('Embarcado');
    await page.getByTestId('import-arrive').click();
    await expect(page.getByTestId('import-status')).toContainText('En aduana');
    await expect(page.getByText('En aduana (DUI pendiente)')).toBeVisible();

    // ── the goods arrive: the receipt belongs to the file and the file is received ──
    await page.goto(`/purchasing/receipts/new?orderId=${order.id}`);
    await page.getByTestId('receipt-confirm').click();
    await expect(page.getByTestId('receipt-status')).toContainText('Confirmada');
    await page.goto(`/purchasing/imports/${file.id}`);
    await expect(page.getByTestId('import-status')).toContainText('Recibido');
    expect(
      (await prisma.product.findUniqueOrThrow({ where: { id: s.productId } })).cost?.toFixed(4) ?? null,
    ).toBe(costBefore);

    // ── CO-15 · the costs: FOB Bs 2.784, freight USD 100 → Bs 696 ──
    await page.getByTestId('import-costs').click();
    await page.getByTestId('import-dui').fill('DUI-E2E-001');
    await page.getByTestId('import-agent').fill('Agencia E2E');
    await page.getByTestId('cost-add').click();
    await page.getByTestId('cost-concept-0').fill('Flete marítimo');
    await page.getByTestId('cost-amount-0').fill('100');
    await expect(page.getByTestId('cost-bob-0')).toContainText('Bs 696,00');
    await expect(page.getByTestId('cost-percent')).toContainText('25,00 %');
    await page.getByTestId('costs-apportion').click();

    // ── CO-16/17 · the apportionment, then the confirmation without touching the cost ──
    await expect(page).toHaveURL(new RegExp(`/purchasing/imports/${file.id}/apportionment`));
    await expect(page.getByTestId('apportion-factor')).toContainText('25,00 %');
    await expect(page.getByTestId('apportion-expenses')).toContainText('Bs 696,00');
    await page.getByTestId('apportion-confirm').click();
    await page.locator('rs-radio-card', { hasText: 'Mantener costo actual' }).click();
    await expect(page.getByTestId('confirm-warning')).toContainText('No se puede deshacer');
    await page.getByTestId('confirm-submit').click();
    await expect(page.getByTestId('import-status')).toContainText('Cerrado');
    await expect(page.getByTestId('import-closed-note')).toContainText('Se mantuvo el costo actual');
    expect((await prisma.purchaseOrder.findUniqueOrThrow({ where: { id: order.id } })).status).toBe(
      'RECEIVED',
    );
    expect(
      (await prisma.product.findUniqueOrThrow({ where: { id: s.productId } })).cost?.toFixed(4) ?? null,
    ).toBe(costBefore);
  },
);
