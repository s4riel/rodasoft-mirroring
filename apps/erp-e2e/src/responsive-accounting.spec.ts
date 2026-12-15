import { sweepModule } from './support/sweep';

/**
 * HU-CON-01, HU-CON-02, HU-CON-03, HU-CON-04, HU-CON-06, HU-CON-18, HU-CON-29 · Responsive sweep of the accounting module on the `tablet` (820×1180) and `mobile` (390×844) projects (tag @responsive): chart, vouchers, receivables, banks, closings, books and fixed assets.
 * Every route of the module (support/routes.ts) fits the screen, shows its heading and its primary action and logs no console error.
 * The documents of the detail routes come from the demo seed or are created with the prefix E2E-RESP and removed afterwards.
 */
// screens that show no button on a small screen: read-only lists and details, or a form whose button appears after a choice
sweepModule('accounting', {
  without: [
    '/accounting/settings',
    '/accounting/pending',
    '/accounting/customers/:customer/collect',
  ],
});
