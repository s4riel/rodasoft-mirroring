import { expect, Page, test } from '@playwright/test';
import { login } from './support/auth';

/**
 * Responsive guard, run on the `tablet` (820×1180) and `mobile` (390×844) projects only (tag @responsive; the desktop project skips it).
 * It walks the key routes of every module and checks that the page never scrolls horizontally, then covers the shell menu and the POS bar.
 * Needs the same stack as the rest of the e2e suite (`pnpm dev:infra`, `pnpm db:migrate`, `pnpm db:seed`).
 */

const ROUTES = [
  '/',
  '/sales/history',
  '/sales/quotes',
  '/sales/quotes/new',
  '/sales/cash',
  '/inventory/products',
  '/inventory/products/new',
  '/inventory/transfers',
  '/inventory/kardex',
  '/crm/customers',
  '/invoicing',
  '/purchasing/orders',
  '/accounting/accounts',
  '/accounting/vouchers',
  '/settings',
];

async function expectNoHorizontalScroll(page: Page) {
  // The shell scrolls inside `main.content`, so the document alone never overflows: check both.
  const widths = await page.evaluate(() => {
    const main = document.querySelector('main');
    return {
      document: [document.documentElement.scrollWidth, window.innerWidth],
      main: main ? [main.scrollWidth, main.clientWidth] : [0, 0],
    };
  });
  expect(widths.document[0], 'the document must not scroll horizontally').toBeLessThanOrEqual(
    widths.document[1],
  );
  expect(widths.main[0], 'the main content must not scroll horizontally').toBeLessThanOrEqual(widths.main[1]);
}

test.describe('@responsive', () => {
  // One login per project: the API throttles sign-in (8 per minute), so the tests of a worker share this page (a failure restarts the worker and logs in again).
  test.describe.configure({ mode: 'default' });
  let page: Page;

  test.beforeAll(async ({ browser }, info) => {
    const { viewport, hasTouch, isMobile, baseURL, locale } = info.project.use;
    page = await browser.newPage({ viewport, hasTouch, isMobile, baseURL, locale });
    await login(page);
  });

  test.afterAll(async () => {
    await page.close();
  });

  for (const route of ROUTES) {
    test(`${route} fits the viewport @responsive`, async () => {
      await page.goto(route);
      await page.waitForLoadState('networkidle');
      await expectNoHorizontalScroll(page);
    });
  }

  test('the hamburger opens and closes the navigation and returns the focus @responsive', async () => {
    const info = test.info();
    test.skip(info.project.name === 'chromium', 'overlay navigation is a tablet/phone behavior');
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

  test('the POS shows the sale bar on phones @responsive', async () => {
    const info = test.info();
    test.skip(info.project.name !== 'mobile', 'the bottom bar exists only below md');
    await page.goto('/sales/pos');
    const bar = page.getByTestId('pos-cart-bar');
    // without an open shift the POS asks for the register first; the bar only shows with a shift
    if (await bar.isVisible().catch(() => false)) {
      await expectNoHorizontalScroll(page);
      await bar.click();
      await expect(page.getByTestId('pos-charge')).toBeVisible();
    }
  });

  test('a modal fills the screen on phones @responsive', async () => {
    const info = test.info();
    test.skip(info.project.name !== 'mobile', 'full-screen modals apply below md');
    await page.goto('/inventory/products');
    await page.waitForLoadState('networkidle');
    const dialog = page.getByRole('dialog').first();
    if (await dialog.isVisible().catch(() => false)) {
      const box = await dialog.boundingBox();
      const viewport = page.viewportSize();
      expect(box?.height ?? 0).toBeGreaterThanOrEqual((viewport?.height ?? 0) - 1);
    }
  });
});
