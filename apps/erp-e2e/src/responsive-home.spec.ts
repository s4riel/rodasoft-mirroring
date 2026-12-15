import { sweepModule } from './support/sweep';

/**
 * HU-CFG-01 · Responsive sweep of the home module on the `tablet` (820×1180) and `mobile` (390×844) projects (tag @responsive): the home page of the shell.
 * Every route of the module (support/routes.ts) fits the screen, shows its heading and its primary action and logs no console error.
 * The documents of the detail routes come from the demo seed or are created with the prefix E2E-RESP and removed afterwards.
 */
// screens that show no button on a small screen: read-only lists and details, or a form whose button appears after a choice
sweepModule('home', {
  without: [
    '/',
  ],
});
