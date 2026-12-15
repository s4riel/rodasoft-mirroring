#!/usr/bin/env node
/**
 * Runs the Playwright suite against the e2e database (tools/e2e/env.mjs), from the repo root so the config resolves its projects.
 *
 *   pnpm e2e                               desktop, tablet and mobile
 *   pnpm e2e --project=chromium            desktop only
 *   pnpm e2e src/crm.spec.ts --grep @HU-CRM-08
 *
 * Every argument goes to `playwright test`. The API, the worker and the ERP should already run with the same variables: Playwright starts
 * the API and the ERP itself when they are down, but never the worker, and several specs wait for its work (entries, e-mails, SIAT jobs).
 */
import { spawnSync } from 'node:child_process';
import { e2eEnv } from './env.mjs';

const healthy = async (url) => {
  try {
    return (await fetch(url, { signal: AbortSignal.timeout(3000) })).ok;
  } catch {
    return false;
  }
};

if (!(await healthy('http://localhost:3000/api/v1/health'))) {
  console.warn('The API is not running on :3000. Playwright will start it, but not the worker: specs that wait for the worker will fail.');
}

const result = spawnSync('pnpm', ['exec', 'playwright', 'test', '-c', 'apps/erp-e2e/playwright.config.ts', ...process.argv.slice(2)], {
  stdio: 'inherit',
  shell: true,
  env: { ...process.env, ...e2eEnv },
});
process.exit(result.status ?? 1);
