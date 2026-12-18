import { PrismaClient } from '@prisma/client';
import { expect, test, type Page } from '@playwright/test';
import { login } from './support/auth';
import { cleanPurchasing, createOrder, createSupplier, scope, type Scope } from './support/purchasing';
import { RS_PREFIX } from './support/reports-data';

/**
 * HU-REP-02 · Reportes › Inventario. The test writes a brand with five products of its own and their stock: A (10 units in the first branch,
 * last moved in June 2025), B (5 in the second, sold 3 in March 2026), C (2, moved 10 days ago), D (none, minimum 5, 12 on order) and E (3,
 * minimum 5, moved 5 days ago), F (4, last moved 120 days ago). So the brand holds 5 products, 24 units and Bs 246,00 at cost; the rest of the
 * demo stock is there too, so the figures of the whole company are only checked for their shape. Needs the demo data from `pnpm db:seed`.
 */

const EMAIL = process.env['SEED_ADMIN_EMAIL'] ?? 'admin@rodalaser.local';
const prisma = new PrismaClient();
const BRAND = `${RS_PREFIX} Marca`;
const CATEGORY = `${RS_PREFIX} Categoría`;
const MARCH = 'from=2026-03-01&to=2026-03-31';
const DAY = 86_400_000;

let s: Scope;
const code = (letter: string) => `ERS-${letter}`;
let b0Name = '';
let b1Name = '';
let w0Name = '';

async function clean(companyId: string) {
  await cleanPurchasing(prisma, companyId);
  const products = await prisma.product.findMany({ where: { companyId, sku: { startsWith: RS_PREFIX } }, select: { id: true } });
  const ids = products.map((p) => p.id);
  // the immutability trigger blocks DELETE on stock_movements; the cleanup bypasses it inside its own transaction
  await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SET LOCAL session_replication_role = replica`;
    await tx.stockMovement.deleteMany({ where: { companyId, productId: { in: ids } } });
  });
  await prisma.stockLevel.deleteMany({ where: { companyId, productId: { in: ids } } });
  await prisma.stockThreshold.deleteMany({ where: { companyId, productId: { in: ids } } });
  await prisma.product.deleteMany({ where: { companyId, id: { in: ids } } });
  await prisma.brand.deleteMany({ where: { companyId, name: BRAND } });
  await prisma.category.deleteMany({ where: { companyId, name: CATEGORY } });
}

test.beforeAll(async () => {
  s = await scope(prisma, EMAIL);
  await clean(s.companyId);
  const branches = await prisma.branch.findMany({ where: { companyId: s.companyId, status: 'ACTIVE' }, orderBy: { code: 'asc' }, take: 2, select: { id: true, name: true } });
  const [b0, b1] = branches as [(typeof branches)[number], (typeof branches)[number]];
  b0Name = b0.name;
  b1Name = b1.name;
  const w0 = await prisma.warehouse.findFirstOrThrow({ where: { companyId: s.companyId, branchId: b0.id, isMain: true, status: 'ACTIVE' }, select: { id: true, name: true } });
  const w1 = await prisma.warehouse.findFirstOrThrow({ where: { companyId: s.companyId, branchId: b1.id, isMain: true, status: 'ACTIVE' }, select: { id: true } });
  w0Name = w0.name;

  const brand = await prisma.brand.create({ data: { companyId: s.companyId, name: BRAND } });
  const category = await prisma.category.create({ data: { companyId: s.companyId, name: CATEGORY } });
  const product = (letter: string, cost: string) =>
    prisma.product.create({ data: { companyId: s.companyId, sku: `${RS_PREFIX}-${letter}`, manufacturerCode: code(letter), brandId: brand.id, categoryId: category.id, name: `Rodamiento ${RS_PREFIX} ${letter}`, salePrice: '50.00', cost } });
  const [pa, pb, pc, pd, pe, pf] = await Promise.all([product('A', '10'), product('B', '20'), product('C', '4'), product('D', '6'), product('E', '6'), product('F', '5')]);
  const ago = (days: number) => new Date(Date.now() - days * DAY);
  const move = (p: { id: string }, warehouseId: string, type: 'INITIAL' | 'SALE', quantity: number, balanceAfter: number, unitCost: string, createdAt: Date) =>
    prisma.stockMovement.create({ data: { companyId: s.companyId, productId: p.id, warehouseId, type, quantity, balanceAfter, unitCost, createdAt, ...(type === 'SALE' ? { refType: 'SALE' } : {}) } });
  await move(pa, w0.id, 'INITIAL', 10, 10, '10', new Date('2025-06-01T12:00:00Z'));
  await move(pb, w1.id, 'INITIAL', 8, 8, '20', new Date('2026-02-01T12:00:00Z'));
  await move(pb, w1.id, 'SALE', -3, 5, '20', new Date('2026-03-10T12:00:00Z'));
  await move(pc, w0.id, 'INITIAL', 2, 2, '4', ago(10));
  await move(pe, w1.id, 'INITIAL', 3, 3, '6', ago(5));
  await move(pf, w0.id, 'INITIAL', 4, 4, '5', ago(120));
  await prisma.stockLevel.createMany({
    data: [
      { companyId: s.companyId, productId: pa.id, warehouseId: w0.id, quantity: 10 },
      { companyId: s.companyId, productId: pb.id, warehouseId: w1.id, quantity: 5 },
      { companyId: s.companyId, productId: pc.id, warehouseId: w0.id, quantity: 2 },
      { companyId: s.companyId, productId: pd.id, warehouseId: w0.id, quantity: 0 },
      { companyId: s.companyId, productId: pe.id, warehouseId: w1.id, quantity: 3 },
      { companyId: s.companyId, productId: pf.id, warehouseId: w0.id, quantity: 4 },
    ],
  });
  await prisma.stockThreshold.createMany({
    data: [
      { companyId: s.companyId, productId: pd.id, warehouseId: w0.id, minStock: 5 },
      { companyId: s.companyId, productId: pe.id, warehouseId: w1.id, minStock: 5 },
    ],
  });
  // twelve units of D on a sent order to the first branch, none received
  const supplier = await createSupplier(prisma, s, 'Inventario');
  await createOrder(prisma, { ...s, productId: pd.id, branchId: b0.id, warehouseId: w0.id }, supplier, { status: 'SENT', quantity: 12, unitCost: '6.00', number: `OC-${RS_PREFIX}-${String(Date.now()).slice(-6)}` });
});

test.afterAll(async () => {
  await clean(s.companyId);
  await prisma.$disconnect();
});

const heading = (page: Page, name: string) => page.getByRole('heading', { name, level: 2 });
/** A page of the reports menu (the section nav beside the report). */
const tab = (page: Page, name: string) => page.getByRole('navigation', { name: 'Reportes', exact: true }).getByRole('link', { name, exact: true });
const rowOf = (page: Page, text: string) => page.getByRole('row').filter({ hasText: text });
const pick = async (page: Page, filter: string, option: string) => {
  await page.locator(`#report-${filter}`).click();
  await page.getByRole('option', { name: option, exact: true }).click();
};

test('the inventory menu opens the four reports', { tag: ['@HU-REP-02'] }, async ({ page }) => {
  await login(page);
  await page.goto('/reports/inventory/valuation');
  await expect(heading(page, 'Stock valorizado')).toBeVisible();
  await tab(page, 'Rotación').click();
  await expect(heading(page, 'Rotación de inventario')).toBeVisible();
  await tab(page, 'Sin movimiento').click();
  await expect(heading(page, 'Productos sin movimiento')).toBeVisible();
  await tab(page, 'Quiebres').click();
  await expect(heading(page, 'Quiebres de stock')).toBeVisible();
  await expect(page).toHaveURL(/\/reports\/inventory\/stockouts/);
});

test('valued stock shows the KPIs and names each warehouse after its branch', { tag: ['@HU-REP-02'] }, async ({ page }) => {
  await login(page);
  await page.goto('/reports/inventory/valuation');

  await expect(heading(page, 'Stock valorizado')).toBeVisible();
  await expect(page.getByTestId('kpi-stock-value')).toContainText('Bs');
  await expect(page.getByTestId('kpi-units')).toBeVisible();
  await expect(page.getByTestId('kpi-items')).toBeVisible();
  // below minimum counts at least the stock levels E wrote (3 of a minimum of 5)
  await expect(page.getByTestId('kpi-below-minimum')).toBeVisible();
  await expect(page.locator('rs-bar-chart')).toBeVisible();
  await expect(page.getByRole('columnheader', { name: 'Sucursal · almacén', exact: true })).toBeVisible();
  await expect(rowOf(page, `${b0Name} · ${w0Name}`).first()).toBeVisible();
  await expect(rowOf(page, `${b1Name} ·`).first()).toBeVisible();
});

test('valued stock grouped by brand and category gives the brand of the test its own row', { tag: ['@HU-REP-02'] }, async ({ page }) => {
  await login(page);
  await page.goto('/reports/inventory/valuation');

  await pick(page, 'groupBy', 'Marca');
  await expect(page).toHaveURL(/groupBy=brand/);
  const brand = rowOf(page, BRAND);
  // five products, 10 + 5 + 2 + 3 + 4 units, Bs 100 + 100 + 8 + 18 + 20 at cost (D has none)
  await expect(brand).toContainText('Bs 246,00');
  await expect(brand).toContainText('24');
  await expect(brand).toContainText('5');

  await pick(page, 'groupBy', 'Categoría');
  await expect(rowOf(page, CATEGORY)).toContainText('Bs 246,00');

  await pick(page, 'groupBy', 'Producto');
  await expect(rowOf(page, code('B'))).toContainText('Bs 100,00');
  await expect(rowOf(page, code('A'))).toContainText('10');
});

test('turnover gives the units sold, the average stock and the cost of sales of a product', { tag: ['@HU-REP-02'] }, async ({ page }) => {
  await login(page);
  await page.goto(`/reports/inventory/turnover?${MARCH}`);

  await expect(heading(page, 'Rotación de inventario')).toBeVisible();
  await expect(page.getByTestId('kpi-turnover')).toBeVisible();
  await expect(page.getByTestId('kpi-cost-of-sales')).toContainText('Bs');
  // B: 8 units on March 1, 5 on March 31 (average 6,5), 3 sold at Bs 20 → turnover 3 / 6,5 = 0,46
  const row = rowOf(page, code('B'));
  await expect(row).toContainText('3');
  await expect(row).toContainText('6,5');
  await expect(row).toContainText('0,46');
  await expect(row).toContainText('Bs 60,00');
  // A had stock the whole month and sold nothing: it is listed with no rotation
  await expect(rowOf(page, code('A'))).toBeVisible();
});

test('no movement lists what has not moved in the chosen days', { tag: ['@HU-REP-02'] }, async ({ page }) => {
  await login(page);
  await page.goto('/reports/inventory/no-movement');

  await expect(heading(page, 'Productos sin movimiento')).toBeVisible();
  await expect(page.locator('#report-days')).toContainText('90 días');
  // A (June 2025), B (March 2026) and F (120 days ago) are older than 90 days; C and E moved this month; D has no stock
  await expect(rowOf(page, code('A'))).toContainText('Bs 100,00');
  await expect(rowOf(page, code('B'))).toBeVisible();
  await expect(rowOf(page, code('F'))).toContainText('Bs 20,00');
  await expect(rowOf(page, code('C'))).toHaveCount(0);
  await expect(rowOf(page, code('E'))).toHaveCount(0);
  await expect(rowOf(page, code('D'))).toHaveCount(0);

  // 180 days leaves F out, 30 days brings nothing of C or E in
  await pick(page, 'days', '180 días');
  await expect(page).toHaveURL(/days=180/);
  await expect(rowOf(page, code('A'))).toBeVisible();
  await expect(rowOf(page, code('F'))).toHaveCount(0);
  await pick(page, 'days', '30 días');
  await expect(rowOf(page, code('F'))).toBeVisible();
  await expect(rowOf(page, code('C'))).toHaveCount(0);
});

test('stock-outs show the minimum and what is already ordered', { tag: ['@HU-REP-02'] }, async ({ page }) => {
  await login(page);
  await page.goto('/reports/inventory/stockouts');

  await expect(heading(page, 'Quiebres de stock')).toBeVisible();
  await expect(page.getByTestId('kpi-out-of-stock')).toBeVisible();
  await expect(page.getByTestId('kpi-below-minimum')).toBeVisible();
  // D: no stock, minimum 5, 12 units on a sent order, named after its branch
  const out = rowOf(page, code('D'));
  await expect(out).toContainText(`${b0Name} · ${w0Name}`);
  await expect(out).toContainText('12');
  await expect(out).toContainText('5');
  // E: 3 units under a minimum of 5, nothing ordered
  const below = rowOf(page, code('E'));
  await expect(below).toContainText('3');
  await expect(below).toContainText('5');
  // A has stock and no minimum: not a stock-out
  await expect(rowOf(page, code('A'))).toHaveCount(0);
});

test('every inventory report offers the export menu', { tag: ['@HU-REP-02'] }, async ({ page }) => {
  await login(page);
  await page.goto('/reports/inventory/valuation');
  await expect(page.getByTestId('kpi-stock-value')).toBeVisible();
  await page.getByRole('button', { name: 'Exportar' }).click();
  await expect(page.getByRole('menuitem', { name: 'Excel' })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'PDF' })).toBeVisible();
});
