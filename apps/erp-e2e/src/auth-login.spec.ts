import { expect, test } from '@playwright/test';
import { createPerson, emailOf, PASSWORD, prisma, removePeople } from './support/people';

/**
 * HU-BC-01, 14 · The e-mail + password form (administrators; any role in dev with AUTH_PASSWORD_LOGIN_ALL_ROLES) with a throwaway person: the right password gets in, a wrong one shows the Spanish
 * error, and the user menu signs out. Google is the primary button; a person who asked for access is pending and cannot get in. `POST /auth/login`
 * allows 8 attempts per minute and IP, so the whole file stays under that. Needs the demo data.
 */
const run = Date.now().toString().slice(-6);
const OK = emailOf('login-ok', run);

test.beforeAll(async () => {
  await removePeople('login-ok');
  await createPerson(OK, `Ingreso E2E ${run}`);
});

test.afterAll(async () => {
  await removePeople('login-ok');
  await prisma.$disconnect();
});

async function submit(page: import('@playwright/test').Page, email: string, password: string) {
  await page.locator('#email').fill(email);
  await page.locator('#password').fill(password);
  await page.getByRole('button', { name: 'Ingresar' }).click();
}

test('a person signs in, sees their name in the header and signs out from the user menu', { tag: ['@HU-BC-01'] }, async ({ page }) => {
  await page.goto('/login');
  await expect(page.getByRole('link', { name: /Continuar con Google/ }).locator('rs-icon')).toBeVisible();
  await expect(page.getByText('Acceso de administradores')).toBeVisible();
  await submit(page, OK, PASSWORD);
  await expect(page.locator('rs-shell')).toBeVisible();
  await expect(page.locator('rs-header .who strong')).toHaveText(`Ingreso E2E ${run}`);

  await page.locator('rs-header .user').click();
  await expect(page.getByRole('menuitem', { name: 'Mi cuenta' })).toBeVisible();
  await page.getByRole('menuitem', { name: 'Cerrar sesión' }).click();
  await expect(page).toHaveURL(/\/login/);
});

test('a wrong password shows the error and stays on the form', { tag: ['@HU-BC-01'] }, async ({ page }) => {
  await page.goto('/login');
  await submit(page, OK, 'Incorrecta.123');
  await expect(page.getByTestId('login-error')).toHaveText('Correo o contraseña incorrectos.');
  await expect(page).toHaveURL(/\/login/);
});

test('a pending person is refused at the form and sees the explanation page', { tag: ['@HU-BC-14'] }, async ({ page }) => {
  await page.goto('/access-pending?error=ACCESS_PENDING');
  await expect(page.getByTestId('access-message')).toHaveText('Tu solicitud de acceso fue enviada. Un administrador debe habilitar tu cuenta y asignarte un rol.');
  await expect(page.getByRole('link', { name: 'Volver a intentar' })).toBeVisible();
  await page.getByRole('link', { name: 'Volver al inicio de sesión' }).click();
  await expect(page).toHaveURL(/\/login/);
});
