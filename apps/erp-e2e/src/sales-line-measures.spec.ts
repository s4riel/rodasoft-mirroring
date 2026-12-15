import { PrismaClient } from '@prisma/client';
import { expect, test } from '@playwright/test';
import { login } from './support/auth';

/**
 * HU-VEN-36 · quotes and orders show each bearing's measures (inner Ø × outer Ø × width) and type, and a line without stock says
 * "Sin existencia": a quote with one 6205-2RS in stock and one 6205-2Z with none, in the editor and in the saved quote; then the
 * 6205-2Z gets stock, the quote becomes an order and the order lines keep the measures. Needs the demo data from `pnpm db:seed`.
 * The test sets the stock of both products in every main warehouse and puts it back, and removes its customer, quote and order.
 * Every main warehouse, because there is one "Principal" per branch: the editor lists them by name only, while the quote detail
 * reads the first by name and id, so with equal names the two may look at different warehouses.
 */

const EMAIL = process.env['SEED_ADMIN_EMAIL'] ?? 'admin@rodalaser.local';
const CUSTOMER = 'Cliente E2E Medidas';
const IN_STOCK = '6205-2RS';
const OUT_OF_STOCK = '6205-2Z';
/** The 6205 family: 25 mm bore, 52 mm outside, 15 mm wide. */
const MEASURES = '25 × 52 × 15 mm';

const prisma = new PrismaClient();
let companyId = '';
let warehouseIds: string[] = [];
/** The stock level before the test, per `productId:warehouseId`. */
const previous = new Map<string, { quantity: number; reserved: number } | null>();
const productIds = new Map<string, string>();

async function setStock(code: string, quantity: number) {
  const productId = productIds.get(code) as string;
  for (const warehouseId of warehouseIds) {
    await prisma.stockLevel.upsert({
      where: { productId_warehouseId: { productId, warehouseId } },
      create: { companyId, productId, warehouseId, quantity, reserved: 0 },
      update: { quantity, reserved: 0 },
    });
  }
}

async function cleanup() {
  if (!companyId) return;
  // the stock level is put back as a whole afterwards, so the reservation of the order needs no release here
  await prisma.salesOrder.deleteMany({ where: { companyId, customer: { name: CUSTOMER } } });
  await prisma.quote.deleteMany({ where: { companyId, customer: { name: CUSTOMER } } });
  await prisma.customer.deleteMany({ where: { companyId, name: CUSTOMER } });
}

test.beforeAll(async () => {
  const membership = await prisma.membership.findFirstOrThrow({
    where: { user: { email: EMAIL }, company: { slug: 'rodalaser' } },
    select: { companyId: true },
  });
  companyId = membership.companyId;
  warehouseIds = (
    await prisma.warehouse.findMany({
      where: { status: 'ACTIVE', isMain: true, companyId },
      select: { id: true },
    })
  ).map((w) => w.id);
  await cleanup();
  for (const code of [IN_STOCK, OUT_OF_STOCK]) {
    const product = await prisma.product.findFirstOrThrow({
      where: { companyId, manufacturerCode: code },
      select: { id: true },
    });
    productIds.set(code, product.id);
    for (const warehouseId of warehouseIds) {
      const level = await prisma.stockLevel.findUnique({
        where: { productId_warehouseId: { productId: product.id, warehouseId } },
      });
      previous.set(
        `${product.id}:${warehouseId}`,
        level ? { quantity: level.quantity, reserved: level.reserved } : null,
      );
    }
  }
  await setStock(IN_STOCK, 5);
  await setStock(OUT_OF_STOCK, 0);
  await prisma.customer.create({
    data: { companyId, name: CUSTOMER, documentType: 1, documentNumber: '99887755' },
  });
});

test.afterAll(async () => {
  await cleanup();
  for (const [key, level] of previous) {
    const [productId, warehouseId] = key.split(':');
    if (level)
      await prisma.stockLevel.update({
        where: { productId_warehouseId: { productId, warehouseId } },
        data: level,
      });
    else await prisma.stockLevel.deleteMany({ where: { productId, warehouseId } });
  }
  await prisma.$disconnect();
});

test(
  'quote and order lines show the measures and type, and "Sin existencia" when there is no stock',
  { tag: ['@HU-VEN-36'] },
  async ({ page }) => {
    await login(page);
    await page.goto('/sales/quotes/new');
    await page.locator('#quote-customer').fill('E2E Medidas');
    await page.getByRole('button', { name: new RegExp(CUSTOMER) }).click();

    // the search results already say the stock
    for (const code of [IN_STOCK, OUT_OF_STOCK]) {
      await page.locator('#quote-product').fill(code);
      const result = page.locator('.result', { hasText: code }).first();
      await expect(result).toContainText(code === IN_STOCK ? 'Disponible 5' : 'Sin existencia');
      await result.click();
    }

    // the editor: each line with its measures, the one without stock flagged
    const lines = page.locator('rs-pos-cart-line');
    await expect(lines).toHaveCount(2);
    const inStock = lines.filter({ hasText: IN_STOCK });
    const outOfStock = lines.filter({ hasText: OUT_OF_STOCK });
    await expect(inStock).toContainText(MEASURES);
    await expect(inStock).toContainText('Rodamientos');
    await expect(inStock).not.toContainText('Sin existencia');
    await expect(outOfStock).toContainText(MEASURES);
    await expect(outOfStock).toContainText('Sin existencia');
    await page.getByTestId('quote-save').click();

    // the saved quote: the same in the detail table
    await expect(page).toHaveURL(/\/sales\/quotes\/[0-9a-f-]{36}$/);
    const rows = page.locator('rs-doc-table tbody tr');
    await expect(rows.filter({ hasText: IN_STOCK })).toContainText(MEASURES);
    await expect(rows.filter({ hasText: IN_STOCK })).not.toContainText('Sin existencia');
    await expect(rows.filter({ hasText: OUT_OF_STOCK })).toContainText(MEASURES);
    await expect(rows.filter({ hasText: OUT_OF_STOCK })).toContainText('Sin existencia');

    // with stock again the warning goes, and the order keeps the measures
    await setStock(OUT_OF_STOCK, 5);
    await page.reload();
    await expect(rows.filter({ hasText: OUT_OF_STOCK })).not.toContainText('Sin existencia');
    await page.getByTestId('quote-convert').click();
    await page.getByTestId('quote-convert-confirm').click();
    await expect(page).toHaveURL(/\/sales\/orders\/[0-9a-f-]{36}$/);
    for (const code of [IN_STOCK, OUT_OF_STOCK])
      await expect(rows.filter({ hasText: code })).toContainText(MEASURES);
  },
);
