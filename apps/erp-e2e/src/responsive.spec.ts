import { PrismaClient } from '@prisma/client';
import { expect, Page, test } from '@playwright/test';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { login } from './support/auth';
import { expectNoHorizontalScroll } from './support/layout';
import { OMITTED, ROUTES } from './support/routes';

/**
 * HU-CFG-01 · Responsive guard of the shell, run on the `tablet` (820×1180) and `mobile` (390×844) projects only (tag @responsive; the
 * desktop project skips it). It covers what the per-module sweeps (`responsive-<module>.spec.ts`) do not: that the list of swept routes
 * matches the route files of the app, the hamburger menu of the shell, the POS bar on phones and the full-screen modal on phones.
 * Needs the demo data from `pnpm db:seed` and the same stack as the rest of the e2e suite.
 */

const EMAIL = process.env['SEED_ADMIN_EMAIL'] ?? 'admin@rodalaser.local';
const prisma = new PrismaClient();

// ── the route list against the route files of the app ──────────────────────────────────────────────────────────────────

/** `apps/erp/src/app`, from the repo root where `pnpm e2e` runs Playwright (or from `apps/erp-e2e`). */
function appFolder(): string {
  for (const root of [process.cwd(), join(process.cwd(), '../..')]) {
    const folder = join(root, 'apps/erp/src/app');
    try {
      readdirSync(folder);
      return folder;
    } catch {
      // try the next root
    }
  }
  throw new Error('apps/erp/src/app not found: run Playwright from the repo root (pnpm e2e)');
}

/** Every file under `folder` whose name ends with one of the suffixes (specs excluded). */
function filesOf(folder: string, suffixes: string[]): string[] {
  return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const path = join(folder, entry.name);
    if (entry.isDirectory()) return filesOf(path, suffixes);
    return suffixes.some((suffix) => entry.name.endsWith(suffix)) && !entry.name.endsWith('.spec.ts') ? [path] : [];
  });
}

/** The `path: '…'` literals of some route or tab files. */
function pathLiterals(files: string[]): string[] {
  return files.flatMap((file) => [...readFileSync(file, 'utf8').matchAll(/\bpath:\s*'([^']*)'/g)].map((match) => match[1]));
}

/** `:anything` → `:`, so a literal `:id` of the app matches the descriptive placeholder (`:sale`) of the list. */
const shape = (path: string) => path.replace(/:[A-Za-z]+/g, ':');

/** Literals that are not screens: the empty path of a layout, the wildcard, the POS (it has its own test below) and the legacy redirect. */
const NOT_SWEPT = new Set(['', '**', 'pos', 'customers']);

test('every route of the ERP is swept, and the list names no route that does not exist', { tag: ['@responsive', '@HU-CFG-01'] }, () => {
  const app = appFolder();
  const missing: string[] = [];
  const known = new Set<string>();
  const sweptPaths = Object.values(ROUTES).flat().map((route) => `${shape(route.path)}/`);

  // the top level: the module prefixes and the routes outside the shell
  for (const path of pathLiterals([join(app, 'app.routes.ts')])) {
    known.add(path);
    const isModule = path in ROUTES;
    if (isModule || NOT_SWEPT.has(path) || path.endsWith('/print') || path in OMITTED) continue;
    missing.push(`app.routes.ts: ${path}`);
  }

  // each module: every literal of its route and tab files appears inside a swept path of that module, as a run of whole segments
  for (const module of Object.keys(ROUTES).filter((name) => name !== 'home')) {
    const sweptOfModule = sweptPaths.filter((path) => path.startsWith(`/${module}/`));
    for (const literal of pathLiterals(filesOf(join(app, 'features', module), ['.routes.ts', '-tabs.ts']))) {
      known.add(literal);
      if (NOT_SWEPT.has(literal)) continue;
      if (!sweptOfModule.some((path) => path.includes(`/${shape(literal)}/`))) missing.push(`${module}: ${literal}`);
    }
  }
  expect(missing, 'routes of the app that support/routes.ts does not sweep (add them, or list them in OMITTED with a reason)').toEqual([]);

  // the other way round: every literal segment of a swept path exists in some route file
  const segments = new Set([...known].flatMap((path) => path.split('/')));
  const unknown = Object.values(ROUTES)
    .flat()
    .flatMap((route) =>
      route.path
        .split('/')
        .filter((segment) => segment && !segment.startsWith(':') && !segments.has(segment))
        .map((segment) => `${route.path}: ${segment}`),
    );
  expect(unknown, 'swept paths with a segment that no route file defines').toEqual([]);

  for (const path of Object.keys(OMITTED)) expect(known.has(path), `OMITTED names ${path}, which no route file defines`).toBe(true);
});

// ── the shell, the POS and the modals ──────────────────────────────────────────────────────────────────────────────────

test.describe('shell', () => {
  // One login per project: the API throttles sign-in (8 per minute), so the tests of a worker share this page (a failure restarts the worker and logs in again).
  test.describe.configure({ mode: 'default' });
  let page: Page;

  /** Closes the shifts of the administrator and drops their open cart, so the POS starts from a known state. */
  async function resetCashier() {
    const user = await prisma.user.findUniqueOrThrow({ where: { email: EMAIL }, select: { id: true } });
    await prisma.posCheckout.deleteMany({ where: { cashierId: user.id, status: 'OPEN' } });
    await prisma.cashShift.updateMany({ where: { openedById: user.id, status: 'OPEN' }, data: { status: 'CLOSED', closedAt: new Date() } });
    return user.id;
  }

  test.beforeAll(async ({ browser }, info) => {
    const { viewport, hasTouch, isMobile, baseURL, locale } = info.project.use;
    page = await browser.newPage({ viewport, hasTouch, isMobile, baseURL, locale });
    await login(page);
  });

  test.afterAll(async () => {
    await page.close();
    await resetCashier();
    await prisma.$disconnect();
  });

  test('the hamburger opens and closes the navigation and returns the focus', { tag: ['@responsive', '@HU-CFG-01'] }, async () => {
    await page.goto('/');
    const menu = page.getByRole('button', { name: 'Menú de navegación' });
    const nav = page.getByRole('navigation', { name: 'Módulos' });
    await expect(nav).toBeHidden();
    await menu.click();
    await expect(nav).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(nav).toBeHidden();
    await expect(menu).toBeFocused();
    await menu.click();
    await nav.getByRole('link').first().click();
    await expect(nav).toBeHidden();
  });

  test('the POS shows the sale bar on phones and opens the charge screen', { tag: ['@responsive', '@HU-VEN-02'] }, async () => {
    test.skip(test.info().project.name !== 'mobile', 'the bottom bar exists only below md');
    // an open shift on purpose: without one the POS asks for the register first and has no bar
    const userId = await resetCashier();
    const register = await prisma.cashRegister.findFirstOrThrow({
      where: { status: 'ACTIVE', branch: { name: 'Huayna Kapac' } },
      orderBy: { name: 'asc' },
      select: { id: true, companyId: true },
    });
    await prisma.cashShift.create({
      data: {
        companyId: register.companyId,
        registerId: register.id,
        number: `E2E-RESP-POS-${Date.now().toString().slice(-6)}`,
        status: 'OPEN',
        openingFloat: '500.00',
        openedById: userId,
      },
    });
    await page.goto('/sales/pos');
    const bar = page.getByTestId('pos-cart-bar');
    await expect(bar).toBeVisible();
    await expectNoHorizontalScroll(page);
    await bar.click();
    await expect(page.getByTestId('pos-charge')).toBeVisible();
  });

  test('a modal fills the screen on phones', { tag: ['@responsive', '@HU-INV-01'] }, async () => {
    test.skip(test.info().project.name !== 'mobile', 'full-screen modals apply below md');
    await page.goto('/inventory/products');
    // the import dialog is a form modal
    const open = page.getByRole('button', { name: /Importar/ });
    await expect(open).toBeVisible();
    await open.click();
    const dialog = page.getByRole('dialog', { name: 'Importar productos' });
    await expect(dialog).toBeVisible();
    // the panel opens with a short animation, so the size is polled until it settles; it is `100dvh` tall, so it is compared with the visible viewport
    await expect
      .poll(async () => {
        const box = await dialog.boundingBox();
        const view = await page.evaluate(() => ({ width: window.visualViewport?.width ?? window.innerWidth, height: window.visualViewport?.height ?? window.innerHeight }));
        return { width: Math.abs((box?.width ?? 0) - view.width) < 1, height: Math.abs((box?.height ?? 0) - view.height) < 1 };
      })
      .toEqual({ width: true, height: true });
  });
});
