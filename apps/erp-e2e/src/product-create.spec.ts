import { expect, Page, test } from '@playwright/test';
import { PrismaClient } from '@prisma/client';
import { login } from './support/auth';

/**
 * HU-INV-06 · creation wizard (IN-03). Needs the demo catalog from `pnpm db:seed`: the 6205-2RS (SKF, 25 × 52 × 15)
 * exists, so the duplicate-code state can be reproduced. Codes carry a timestamp so the flows can run again.
 */

const stamp = () => `E2E${Date.now()}`;

const prisma = new PrismaClient();

/**
 * The bearing flow links its new product to a demo reference of the same measures (the 6205-2RS). Other specs count the
 * equivalents of the demo catalog, so the links of the products made here (codes E2E…) are removed at the end.
 */
test.afterAll(async () => {
  const own = { manufacturerCode: { startsWith: 'E2E' } };
  await prisma.equivalence.deleteMany({ where: { OR: [{ productA: own }, { productB: own }] } });
  await prisma.$disconnect();
});

/**
 * Chooses an option of an `rs-select` by its inputId (the combobox button) and the option label. Brand options read
 * "SKF SKF" (logo text, then label), so the label is matched at the start of the name.
 */
async function choose(page: Page, inputId: string, label: string) {
  await page.locator(`#${inputId}`).click();
  await page.getByRole('option', { name: new RegExp(`^${label}\\b`) }).click();
}

async function startCategory(page: Page, category: string) {
  await page.goto('/inventory/products/new');
  await page.getByRole('radio', { name: new RegExp(category) }).click();
  await page.getByRole('button', { name: 'Continuar' }).click();
  await expect(page).toHaveURL(/\/inventory\/products\/new\/[0-9a-f-]{36}$/);
}

/** Fills the identification step; the live code check runs after the typing stops. */
async function identify(page: Page, code: string, brand: string, subcategory?: string) {
  await page.locator('#wizard-code').fill(code);
  await choose(page, 'wizard-brand', brand);
  if (subcategory) await choose(page, 'wizard-subcategory', subcategory);
}

const next = (page: Page) => page.getByRole('button', { name: 'Siguiente' }).click();

/** The generic technical fields of the categories that have none of their own (material and main measure are required). */
async function fillGenericSpecs(page: Page) {
  await page.locator('#attr-material').fill('Aluminio');
  await page.locator('#attr-mainMeasure').fill('1 L');
}

/** A 1 x 1 PNG, enough for the upload checks (they read the file signature). */
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

test.beforeEach(async ({ page }) => {
  await login(page);
});

test(
  'creates a bearing: duplicate code first, then fix, dimensions, missing price, stock and the product sheet',
  { tag: ['@HU-INV-06'] },
  async ({ page }) => {
    // a product that already uses the code for SKF, so the duplicate does not depend on the seed data
    const taken = stamp();
    await startCategory(page, 'Lubricantes y grasas');
    await identify(page, taken, 'SKF');
    await next(page);
    await fillGenericSpecs(page);
    await next(page);
    await page.locator('#wizard-price').fill('80.00');
    await next(page);
    await page.getByRole('button', { name: 'Crear producto' }).click();
    await expect(page).toHaveURL(/\/inventory\/products\/[0-9a-f-]{36}$/);
    await expect(page.getByText('Producto creado correctamente.')).toBeVisible();

    await startCategory(page, 'Rodamientos');
    await identify(page, taken, 'SKF', 'Rígidos de bolas');

    // duplicate code: the live check shows the error and "Siguiente" stays on the step
    await expect(page.getByText('Código duplicado')).toBeVisible();
    await next(page);
    await expect(page.getByRole('heading', { name: 'Identificación' })).toBeVisible();

    await page.locator('#wizard-code').fill(stamp());
    await expect(page.getByText('Código duplicado')).toHaveCount(0);
    await next(page);

    // dimensions (bearings only)
    await expect(page.getByRole('heading', { name: 'Dimensiones' })).toBeVisible();
    await page.locator('#wizard-d').fill('25');
    await page.locator('#wizard-big-d').fill('52');
    await page.locator('#wizard-b').fill('15');
    await next(page);

    // specifications, then price: missing price blocks the step
    await next(page);
    await expect(page.getByRole('heading', { name: 'Precio e inventario' })).toBeVisible();
    await next(page);
    await expect(page.getByText('Falta el precio de venta')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Precio e inventario' })).toBeVisible();

    await page.locator('#wizard-price').fill('245.00');
    await page.locator('#wizard-stock').fill('24');
    await next(page);

    await expect(page.getByRole('heading', { name: 'Fotos y ficha técnica' })).toBeVisible();
    await next(page);
    await expect(page.getByRole('heading', { name: 'Revisa antes de guardar' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Equivalencias', exact: true })).toBeVisible();
    // candidates by measures: link the first one before saving, if the catalog has one for 25 × 52 × 15
    const candidate = page.getByRole('button', { name: 'Vincular' }).first();
    if (await candidate.count()) {
      await candidate.click();
      await expect(page.getByRole('button', { name: 'Vinculado' }).first()).toBeVisible();
    }
    // a reference of other measures is shown, but it cannot be linked: only the same type and d x D x B are
    await page.getByPlaceholder('Código, medida o marca').fill('6305-2RS');
    const other = page.locator('.candidates li').filter({ hasText: '6305-2RS' });
    await expect(other).toContainText('Medidas distintas');
    await expect(other.getByRole('button', { name: 'Vincular' })).toBeDisabled();

    await page.getByRole('button', { name: 'Guardar producto' }).click();
    // the product sheet opens right away, with the success message, and shows the stock
    await expect(page).toHaveURL(/\/inventory\/products\/[0-9a-f-]{36}$/);
    await expect(page.getByText('Producto creado correctamente.')).toBeVisible();
    // every link chosen on the last step was made
    await expect(page.getByText('No se pudo vincular')).toHaveCount(0);
    await expect(page.locator('rs-kpi-card', { hasText: 'Stock' })).toContainText('24');
  },
);

test('creates a product of a category with 4 steps', { tag: ['@HU-INV-06'] }, async ({ page }) => {
  await startCategory(page, 'Lubricantes y grasas');
  await identify(page, stamp(), 'SKF');
  await next(page);
  await expect(page.locator('#attr-material')).toBeVisible();
  await next(page);
  // the generic fields are required: the step does not move on without them
  await expect(page.getByRole('heading', { name: 'Especificaciones' })).toBeVisible();
  await fillGenericSpecs(page);
  await next(page);
  await page.locator('#wizard-price').fill('80.00');
  await next(page);
  await expect(page.getByRole('button', { name: 'Crear producto' })).toBeVisible();
  await page.getByRole('button', { name: 'Crear producto' }).click();
  await expect(page).toHaveURL(/\/inventory\/products\/[0-9a-f-]{36}$/);
  await expect(page.getByText('Producto creado correctamente.')).toBeVisible();
});

test(
  'uploads a photo on the last step and saves it with the product',
  { tag: ['@HU-INV-06'] },
  async ({ page }) => {
    await startCategory(page, 'Lubricantes y grasas');
    await identify(page, stamp(), 'SKF');
    await next(page);
    await fillGenericSpecs(page);
    await next(page);
    await page.locator('#wizard-price').fill('80.00');
    await next(page);

    await expect(page.getByRole('heading', { name: 'Fotos y ficha técnica' })).toBeVisible();
    await page
      .locator('input[type=file][accept^="image"]')
      .setInputFiles({ name: 'foto.png', mimeType: 'image/png', buffer: PNG });
    await expect(page.locator('rs-file-item img')).toBeVisible();

    await page.getByRole('button', { name: 'Crear producto' }).click();
    await expect(page).toHaveURL(/\/inventory\/products\/[0-9a-f-]{36}$/);
    await expect(page.getByText('Producto creado correctamente.')).toBeVisible();
  },
);

test(
  'shows the eleven root categories of the demo catalog as cards',
  { tag: ['@HU-INV-06'] },
  async ({ page }) => {
    await page.goto('/inventory/products/new');
    await expect(page.getByRole('radio')).toHaveCount(11);
    await expect(page.getByRole('button', { name: 'Continuar' })).toBeDisabled();
  },
);

test(
  'saves a draft, finds it under Borrador and resumes it in the wizard',
  { tag: ['@HU-INV-06'] },
  async ({ page }) => {
    const code = stamp();
    await startCategory(page, 'Lubricantes y grasas');
    await identify(page, code, 'SKF');
    await page.getByRole('button', { name: 'Guardar borrador' }).click();
    await expect(page).toHaveURL(/status=DRAFT/);

    await page
      .getByRole('button', { name: /Acciones de/ })
      .first()
      .click();
    await page.getByRole('menuitem', { name: 'Ver detalles' }).click();
    await expect(page).toHaveURL(/\/inventory\/products\/[0-9a-f-]{36}\/draft$/);
    await expect(page.locator('#wizard-code')).toHaveValue(code);
  },
);

test(
  '"Nuevo producto" opens the category cards instead of the coming-soon toast',
  { tag: ['@HU-INV-06'] },
  async ({ page }) => {
    await page.goto('/inventory/products');
    await page.getByRole('button', { name: 'Nuevo producto' }).first().click();
    await expect(page).toHaveURL(/\/inventory\/products\/new$/);
    await expect(page.getByText('Esta acción estará disponible próximamente.')).toHaveCount(0);
  },
);
