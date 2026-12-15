import { sweepModule } from './support/sweep';

/**
 * HU-CFG-01, HU-CFG-02, HU-CFG-03, HU-CFG-04, HU-CFG-05, HU-CFG-07 · Responsive sweep of the settings module on the `tablet` (820×1180) and `mobile` (390×844) projects (tag @responsive): company, users and roles, taxes, numbering, integrations and data.
 * Every route of the module (support/routes.ts) fits the screen, shows its heading and its primary action and logs no console error.
 * The documents of the detail routes come from the demo seed or are created with the prefix E2E-RESP and removed afterwards.
 */
// screens that show no button on a small screen: read-only lists and details, or a form whose button appears after a choice
sweepModule('settings', {
  without: [
    '/settings/overview',
    '/settings/numbering',
  ],
});
