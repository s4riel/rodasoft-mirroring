import { expect, Locator, Page } from '@playwright/test';

/**
 * Selectors that work on desktop and on touch viewports. Below the `md` breakpoint `rs-doc-table` swaps its `<table>` for a list of
 * cards (`ul.cards > li.card`) and `rs-product-table` restyles its `role="row"` blocks as cards, so a spec that looks for `tr` finds
 * nothing on a phone. These helpers find the row (desktop) or the card (mobile) by role and text and never change what desktop does.
 */

/** The row of a table, or the card that replaces it on small screens, that contains this text. `scope` narrows the search (a dialog, `main`…). */
export function rowOf(page: Page, text: string | RegExp, scope?: Locator): Locator {
  const root = scope ?? page;
  return root
    .getByRole('row')
    .or(root.locator('rs-doc-table li.card'))
    .filter({ hasText: text })
    .first();
}

/** Opens the row (or card) that contains this text: a click on the row, which in the tables of the ERP navigates to its detail. */
export async function openRow(page: Page, text: string | RegExp, scope?: Locator): Promise<void> {
  const row = rowOf(page, text, scope);
  await expect(row).toBeVisible();
  await row.click();
}

/**
 * Chooses an option of an `rs-select` by its inputId (the combobox button). A string matches a fragment of the label, `exact` the whole
 * label and a regular expression the accessible name; `scope` limits the search (a dialog). Strict like the local copies it replaces: two
 * matching options are an error, not a silent first pick.
 */
export async function choose(
  page: Page,
  inputId: string,
  label: string | RegExp,
  options: { exact?: boolean; scope?: Locator } = {},
): Promise<void> {
  const combobox = page.locator(`#${inputId}`);
  await combobox.scrollIntoViewIfNeeded();
  await combobox.click();
  const root = options.scope ?? page;
  const option =
    typeof label === 'string' && !options.exact
      ? root.locator('li[role="option"]').filter({ hasText: label })
      : root.getByRole('option', { name: label, exact: typeof label === 'string' ? true : undefined });
  // the menu is floating: on a small screen it can open partly below the fold
  await option.scrollIntoViewIfNeeded();
  await option.click();
}

/** Toggles the chip with this label (the chip host does not react, its button does). */
export async function chip(page: Page, label: string, scope: string | Locator = 'main'): Promise<void> {
  const root = typeof scope === 'string' ? page.locator(scope) : scope;
  const button = root.locator('rs-filter-chip').filter({ hasText: label }).getByRole('button').first();
  await button.scrollIntoViewIfNeeded();
  await button.click();
}

/**
 * The page never scrolls sideways. The shell scrolls inside `main.content`, so the document alone never overflows: check both.
 */
export async function expectNoHorizontalScroll(page: Page): Promise<void> {
  const widths = await page.evaluate(() => {
    const main = document.querySelector('main');
    return {
      document: [document.documentElement.scrollWidth, window.innerWidth],
      main: main ? [main.scrollWidth, main.clientWidth] : [0, 0],
    };
  });
  expect(widths.document[0], 'the document must not scroll horizontally').toBeLessThanOrEqual(widths.document[1]);
  expect(widths.main[0], 'the main content must not scroll horizontally').toBeLessThanOrEqual(widths.main[1]);
}

/** The element lies fully inside the viewport (not hidden behind the fold or past an edge). */
export async function expectInViewport(page: Page, locator: Locator, what: string): Promise<void> {
  await expect(locator, `${what} must be visible`).toBeVisible();
  const box = await locator.boundingBox();
  const viewport = page.viewportSize();
  if (!box || !viewport) throw new Error(`${what} has no box or the page has no viewport`);
  expect(box.x, `${what} starts left of the viewport`).toBeGreaterThanOrEqual(-1);
  expect(box.y, `${what} starts above the viewport`).toBeGreaterThanOrEqual(-1);
  expect(box.x + box.width, `${what} ends right of the viewport`).toBeLessThanOrEqual(viewport.width + 1);
  expect(box.y + box.height, `${what} ends below the viewport`).toBeLessThanOrEqual(viewport.height + 1);
}

/**
 * Chooses an action of the three-dots menu (`rs-row-action`) of a table row or card: opens the menu of the row, then clicks the item.
 * The destructive items are last in every menu. `name` is the visible text of the item ("Editar", "Desactivar"…).
 */
export async function chooseRowAction(row: Locator, name: string | RegExp): Promise<void> {
  await row.getByRole('button', { name: /^Acciones/ }).click();
  await row.page().getByRole('menuitem', { name }).click();
}
