import { BrowserContext, expect, Page } from '@playwright/test';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** Seeded administrator (apps/api/prisma/seed.ts); override with the same variables the seed reads. */
const EMAIL = process.env['SEED_ADMIN_EMAIL'] ?? 'admin@rodalaser.local';
const PASSWORD = process.env['SEED_ADMIN_PASSWORD'] ?? 'Rodalaser.2026';
/** Same default as playwright.config.ts. */
const ERP_URL = process.env['E2E_ERP_URL'] ?? 'http://rodalaser.localhost:4200';

type Cookies = Awaited<ReturnType<BrowserContext['cookies']>>;

/**
 * `POST /auth/login` allows 8 attempts per minute and IP (auth.controller.ts), and the suite has far
 * more tests than that. So the session is signed in once through the form and then reused: the
 * cookies of the browser (the httpOnly refresh cookie) are kept in a file and given to the next test.
 *
 * The refresh token rotates on every page load, and presenting a used one revokes the whole family.
 * A static Playwright `storageState` would therefore die after the first test: instead every
 * successful `/auth/login` or `/auth/refresh` response saves the cookies again, so the file always
 * holds the latest, unused token. When the file is missing or its session is gone (another database,
 * a test that signed out), the form is used as before.
 *
 * The file lives in the OS temp folder and is keyed by ERP URL, database and user, so a run against
 * another database never picks it up.
 */
const sessionFile = (baseURL: string) => {
  const key = createHash('sha256')
    .update([baseURL, process.env['DATABASE_URL'] ?? '', EMAIL].join('|'))
    .digest('hex')
    .slice(0, 16);
  return join(tmpdir(), 'rodasoft-e2e-auth', `${key}.json`);
};

const tracked = new WeakSet<BrowserContext>();

/** Saves the cookies each time the API hands out a new refresh token in this context. */
function trackSession(context: BrowserContext, file: string) {
  if (tracked.has(context)) return;
  tracked.add(context);
  context.on('response', async (response) => {
    if (!/\/api\/v1\/auth\/(login|refresh)$/.test(new URL(response.url()).pathname) || !response.ok()) return;
    try {
      const cookies: Cookies = await context.cookies();
      mkdirSync(join(file, '..'), { recursive: true });
      writeFileSync(file, JSON.stringify(cookies));
    } catch {
      // the context closed while the response arrived: the previous file stays valid
    }
  });
}

function savedCookies(file: string): Cookies | null {
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as Cookies;
  } catch {
    return null;
  }
}

/** Waits until the app either shows the shell (signed in) or the sign-in form. */
async function signedIn(page: Page): Promise<boolean> {
  const form = page.locator('#email');
  await expect(page.locator('rs-shell').or(form)).toBeVisible({ timeout: 15_000 });
  return !(await form.isVisible());
}

export async function login(page: Page) {
  const file = sessionFile(ERP_URL);
  const context = page.context();
  trackSession(context, file);

  const cookies = savedCookies(file);
  if (cookies?.length) {
    await context.addCookies(cookies);
    await page.goto('/');
    if (await signedIn(page)) return;
    rmSync(file, { force: true });
    await context.clearCookies();
  }

  await page.goto('/login');
  await page.locator('#email').fill(EMAIL);
  await page.locator('#password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Ingresar' }).click();
  await expect(page).not.toHaveURL(/\/login/);
}

