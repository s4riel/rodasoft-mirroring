import { ConsoleMessage, expect, Locator, Page, Response, test } from '@playwright/test';
import { PrismaClient } from '@prisma/client';
import { login } from './auth';
import { expectInViewport, expectNoHorizontalScroll } from './layout';
import { ROUTES, RouteModule, SweptRoute } from './routes';
import { cleanRouteData, fillRoute, routeIds, RouteIds } from './routes-data';

/**
 * The responsive sweep of one module: every route of `ROUTES[module]` is opened on the project's viewport (tablet or mobile; the specs
 * carry the tag @responsive) and must
 *   1. not scroll horizontally,
 *   2. show an `h1`,
 *   3. keep its primary action inside the viewport (the first button of the page header, or the last one of the sticky bottom bar of
 *      the forms), unless the route is listed in `without`,
 *   4. log no console error and throw no page error.
 *
 * The documents the detail routes open come from `support/routes-data.ts`. One sign-in per project: the API throttles it (8 a minute),
 * so the tests of the module share one page.
 */

/** Console messages that say nothing about the screen under test. */
const IGNORED_ERRORS = [/favicon/i];

/**
 * Answers the screens ask for on purpose and show as a state, not as a failure: a sale with no cancellation request answers 404, and an
 * import with nothing received yet answers 409 "nothing to apportion". The browser logs both as console errors.
 */
const EXPECTED_RESPONSES = [/\/sales\/sales\/[0-9a-f-]+\/cancellation-request$/, /\/purchasing\/imports\/[0-9a-f-]+\/apportionment$/];
const isExpected = (url: string) => EXPECTED_RESPONSES.some((pattern) => pattern.test(new URL(url).pathname));

/**
 * The primary action of the screen, in order of preference: the last button of a sticky bottom bar, the first button of the page header
 * (not the "more" toggle), the submit button of a form, the last button of its `.actions` row, or else the last button of the screen
 * outside its tables. A form's buttons sit at its end, so the
 * check scrolls to them first: what must hold is that they are reachable and not cut off by an edge.
 */
async function findPrimaryAction(page: Page): Promise<Locator | null> {
  const candidates = [
    page.locator('rs-action-bar button:visible').last(),
    page.locator('rs-page-header .actions button:visible:not(.more-toggle), rs-page-header .actions a:visible').first(),
    page.locator('main form button[type="submit"]:visible').last(),
    page.locator('main .actions button:visible').last(),
    page.locator('main button.rs-button--primary:visible').last(),
    page.locator('main button.rs-button:visible:not(rs-doc-table *, rs-product-table *)').last(),
  ];
  for (const candidate of candidates) if (await candidate.count()) return candidate;
  return null;
}

export interface SweepOptions {
  /** Routes whose screen has no primary action (reports, read-only lists): the action check is skipped for them, and only for them. */
  without?: readonly string[];
  /** Routes that break on a small screen today: `test.fixme` with the reason. */
  fixme?: Readonly<Record<string, string>>;
}

export function sweepModule(module: RouteModule | 'home', options: SweepOptions = {}): void {
  const prisma = new PrismaClient();
  const without = new Set(options.without ?? []);
  let page: Page;
  let ids: RouteIds = {};

  test.describe.configure({ mode: 'default' });

  test.beforeAll(async ({ browser }, info) => {
    test.setTimeout(180_000);
    await cleanRouteData(prisma).catch(() => undefined);
    ids = module === 'home' ? {} : await routeIds(prisma, module);
    const { viewport, hasTouch, isMobile, baseURL, locale } = info.project.use;
    page = await browser.newPage({ viewport, hasTouch, isMobile, baseURL, locale });
    await login(page);
  });

  test.afterAll(async () => {
    await page?.close();
    await cleanRouteData(prisma).catch(() => undefined);
    await prisma.$disconnect();
  });

  for (const route of ROUTES[module]) {
    const tags = ['@responsive', ...route.stories.map((story) => `@${story}`)];
    const title = `${route.path} fits the screen: no sideways scroll, a heading, its action in view, no console errors`;
    const reason = options.fixme?.[route.path];
    if (reason) {
      test.fixme(title, { tag: tags }, () => undefined);
      continue;
    }
    test(title, { tag: tags }, async () => {
      test.setTimeout(90_000);
      await sweepRoute(page, route, ids, !without.has(route.path));
    });
  }
}

async function sweepRoute(page: Page, route: SweptRoute, ids: RouteIds, expectAction: boolean): Promise<void> {
  const problems: string[] = [];
  const onConsole = (message: ConsoleMessage) => {
    const url = message.location().url;
    if (message.type() === 'error' && !IGNORED_ERRORS.some((pattern) => pattern.test(message.text())) && !(url && isExpected(url))) {
      problems.push(`${message.text()} ${message.location().url}`.trim());
    }
  };
  const onPageError = (error: Error) => problems.push(error.message);
  page.on('console', onConsole);
  const failed: string[] = [];
  const onResponse = (response: Response) => {
    if (response.status() >= 400 && !isExpected(response.url())) failed.push(`${response.status()} ${response.request().method()} ${new URL(response.url()).pathname}`);
  };
  page.on('pageerror', onPageError);
  page.on('response', onResponse);
  try {
    await page.goto(fillRoute(route.path, ids));
    await expect(page.locator('main h1').first(), 'the page needs a heading').toBeVisible({ timeout: 30_000 });
    await page.waitForLoadState('networkidle');

    await expectNoHorizontalScroll(page);

    if (expectAction) {
      const action = await findPrimaryAction(page);
      expect(action, 'the screen needs a primary action (list the route in `without` when it has none)').not.toBeNull();
      await action?.scrollIntoViewIfNeeded();
      if (action) await expectInViewport(page, action, 'the primary action');
    }

    expect([...problems, ...failed], 'the page logged errors or got failed API responses').toEqual([]);
  } finally {
    page.off('console', onConsole);
    page.off('pageerror', onPageError);
    page.off('response', onResponse);
  }
}
