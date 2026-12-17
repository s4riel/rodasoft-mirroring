import { expect, test } from '@playwright/test';
import { createPerson, emailOf, PASSWORD, prisma, removePeople } from './support/people';

/**
 * HU-BC-11, 12 · Mi cuenta with a throwaway person: the user menu opens the page, the name changes (the e-mail is read-only, sign-in is
 * Google only), and the sessions list marks "Este dispositivo" and closes another device. Needs the demo data.
 */
const run = Date.now().toString().slice(-6);
const EMAIL = emailOf('account', run);

test.beforeAll(async () => {
  await removePeople('account');
  await createPerson(EMAIL, `Cuenta E2E ${run}`);
});

test.afterAll(async () => {
  await removePeople('account');
  await prisma.$disconnect();
});

async function signIn(page: import('@playwright/test').Page, password: string) {
  await page.goto('/login');
  await page.locator('#email').fill(EMAIL);
  await page.locator('#password').fill(password);
  await page.getByRole('button', { name: 'Ingresar' }).click();
  await expect(page.locator('rs-shell')).toBeVisible();
}

test('the person edits their name and sees and closes their sessions', { tag: ['@HU-BC-11', '@HU-BC-12'] }, async ({ page, browser }) => {
  await signIn(page, PASSWORD);
  await page.locator('rs-header .user').click();
  await page.getByRole('menuitem', { name: 'Mi cuenta' }).click();
  await expect(page.getByRole('heading', { name: 'Mi cuenta', level: 1 })).toBeVisible();
  await expect(page.getByTestId('account-email')).toHaveText(EMAIL);

  await page.getByTestId('account-name').fill(`Cuenta Editada ${run}`);
  await page.getByTestId('account-name-save').click();
  await expect(page.getByText('Tu nombre se actualizó.')).toBeVisible();
  await expect(page.locator('rs-header .who strong')).toHaveText(`Cuenta Editada ${run}`);

  // a second device
  const other = await browser.newContext({ baseURL: page.url().split('/account')[0], locale: 'es-BO' });
  const otherPage = await other.newPage();
  await signIn(otherPage, PASSWORD);
  await page.reload();
  await expect(page.getByTestId('session-current')).toHaveText('Este dispositivo');
  const closeButtons = page.locator('[data-testid^="session-close-"]');
  await expect(closeButtons).toHaveCount(1);
  await closeButtons.first().click();
  await expect(page.getByText('Sesión cerrada.')).toBeVisible();
  await expect(closeButtons).toHaveCount(0);
  await other.close();

  // the throwaway person has a password: the section is there (Mi cuenta, HU-BC-11)
  await expect(page.getByTestId('account-signin')).toHaveText('Google o correo y contraseña');
  await expect(page.getByTestId('password-section')).toBeVisible();
});
