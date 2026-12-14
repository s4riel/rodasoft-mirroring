import { PrismaClient } from '@prisma/client';
import { expect, test } from '@playwright/test';
import { login } from './support/auth';
import { cleanPurchasing, createOrder, createSupplier, scope, type Scope } from './support/purchasing';

/**
 * HU-COM-03, 13, 14 · A sent order is received all or nothing: when the form shows a difference the receipt cannot be confirmed (there are no
 * partial receipts); with every piece the receipt is confirmed, the order is received, the page says "Todo coincide con la orden" and
 * "Ver kardex" opens the movements. Needs the demo data from `pnpm db:seed`. The stock movements of a receipt cannot be deleted (the kardex is immutable): the flow adds 10 pieces to the first product of the demo.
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
  'a short receipt is refused and the whole order is received with one receipt',
  { tag: ['@HU-COM-03', '@HU-COM-13', '@HU-COM-14'] },
  async ({ page }) => {
    const supplier = await createSupplier(prisma, s, 'Recepción');
    const order = await createOrder(prisma, s, supplier, {
      status: 'SENT',
      quantity: 10,
      unitCost: '12.5000',
      number: `E2E-${String(Date.now()).slice(-6)}`,
    });
    const item = order.items[0].id;
    await login(page);

    // ── CO-09 · "Nueva recepción" lists the orders that can receive ──
    await page.goto('/purchasing/receipts');
    await page.getByTestId('receipts-new').or(page.getByTestId('receipts-empty-new')).first().click();
    await page.getByTestId(`picker-order-${order.number}`).click();
    await expect(page).toHaveURL(new RegExp(`/purchasing/receipts/new\\?orderId=${order.id}`));

    // ── CO-10/11 · 7 of 10 arrived: the difference is shown and the receipt cannot be confirmed ──
    await expect(page.getByTestId('receipt-matches')).toBeVisible();
    await page.getByTestId(`received-${item}`).fill('7');
    await expect(page.getByTestId('receipt-partial-refused')).toBeVisible();
    await expect(page.getByTestId('receipt-confirm')).toBeDisabled();
    expect(await prisma.goodsReceipt.count({ where: { purchaseOrderId: order.id } })).toBe(0);

    // ── CO-12 · every piece arrived: the receipt is confirmed and the order is received ──
    await page.getByTestId(`received-${item}`).fill('10');
    await expect(page.getByTestId('receipt-matches')).toBeVisible();
    await page.getByTestId('receipt-confirm').click();
    await expect(page.getByTestId('receipt-status')).toContainText('Confirmada');
    await expect(page.getByText('Todo coincide con la orden')).toBeVisible();
    expect((await prisma.purchaseOrder.findUniqueOrThrow({ where: { id: order.id } })).status).toBe(
      'RECEIVED',
    );

    // ── "Ver kardex" ──
    await page.getByTestId('receipt-kardex').click();
    await expect(page).toHaveURL(/\/inventory\/kardex\?/);
  },
);
